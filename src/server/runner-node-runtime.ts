import {
  createBearerAuthenticator,
  type AccessTokenVerifier,
  type BearerAuthenticationConfig,
} from "../api/bearer-authentication.ts";
import {
  createCustodyHandlers,
  type CustodyHandlerDependencies,
} from "../api/custody-handlers.ts";
import {
  createMissionApi,
  type MissionApiDependencies,
} from "../api/mission-api.ts";
import {
  createNetworkOperationsHandlers,
  type NetworkOperationsHandlerDependencies,
} from "../api/network-operations-handlers.ts";
import { createRunnerApiRouter } from "../api/http-router.ts";
import { createOutboxOperationsHandlers } from "../api/outbox-operations-handlers.ts";
import { createPushDeviceHandlers, type PushDeviceHandlerDependencies } from "../api/push-device-handlers.ts";
import type { OutboxOperationsStore } from "../domain/mission/outbox-operations.ts";
import type { OperationsPrincipal } from "../domain/mission/network-operations-queries.ts";
import type { ProviderHealthReport } from "./provider-runtime.ts";
import {
  createNodeHttpServer,
  type NodeHttpAdapterOptions,
} from "./node-http-adapter.ts";

export interface RunnerNodeRuntimeDependencies {
  /** Must perform cryptographic signature verification against trusted issuer keys. */
  readonly accessTokenVerifier: AccessTokenVerifier;
  readonly bearerAuthentication: BearerAuthenticationConfig;
  readonly mission: Omit<MissionApiDependencies, "authenticate" | "now" | "newId">;
  readonly operations: Omit<NetworkOperationsHandlerDependencies, "authenticate" | "now">;
  readonly custody: Omit<CustodyHandlerDependencies, "authenticate" | "now" | "createId">;
  readonly outboxOperations: OutboxOperationsStore;
  /** Push device registration; absent when the host has no push tables (e.g. local compose). */
  readonly push?: Omit<PushDeviceHandlerDependencies, "authenticate" | "now">;
  readonly now?: () => string;
  readonly createId?: () => string;
  readonly readinessCheck?: () => Promise<boolean>;
  readonly providerHealthCheck?: () => Promise<ProviderHealthReport>;
}

/**
 * Composes one verified bearer authenticator across mission, operations and custody
 * handlers and returns a Fetch-compatible request handler for any trusted host.
 *
 * Database repositories, private custody storage, pricing/screening providers and
 * the cryptographic token verifier remain explicit host-supplied dependencies.
 */
export function createRunnerRequestHandler(
  dependencies: RunnerNodeRuntimeDependencies,
  onError?: (error: unknown) => void,
): (request: Request) => Promise<Response> {
  const now = dependencies.now ?? (() => new Date().toISOString());
  const createId = dependencies.createId ?? (() => globalThis.crypto.randomUUID());
  const authenticate = createBearerAuthenticator(
    dependencies.accessTokenVerifier,
    dependencies.bearerAuthentication,
  );

  const missionApi = createMissionApi({
    ...dependencies.mission,
    authenticate: async (request): Promise<{ actorId: string; role: OperationsPrincipal["role"] } | null> => {
      const principal = await authenticate(request);
      return principal ? { actorId: principal.actorId, role: principal.role } : null;
    },
    now,
    newId: createId,
  });
  const operations = createNetworkOperationsHandlers({
    ...dependencies.operations,
    authenticate,
    now,
  });
  const custody = createCustodyHandlers({
    ...dependencies.custody,
    authenticate,
    now,
    createId,
  });

  const outboxOperations = createOutboxOperationsHandlers({
    store: dependencies.outboxOperations, authenticate, now,
  });
  const push = dependencies.push ? createPushDeviceHandlers({
    ...dependencies.push, authenticate, now,
  }) : undefined;
  const router = createRunnerApiRouter({
    missionApi, operations, custody, outboxOperations, ...(push ? { push } : {}),
  });
  const handler = async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    if (url.pathname === "/v1/operations/provider-health" && request.method === "GET") {
      const principal = await authenticate(request);
      if (!principal) return new Response(JSON.stringify({ error: "UNAUTHENTICATED" }), {
        status: 401,
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
      });
      if (principal.role !== "dispatcher" && principal.role !== "trust_operator") {
        return new Response(JSON.stringify({ error: "FORBIDDEN" }), {
          status: 403,
          headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
        });
      }
      if (!dependencies.providerHealthCheck) {
        return new Response(JSON.stringify({ error: "PROVIDER_HEALTH_NOT_CONFIGURED" }), {
          status: 503,
          headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
        });
      }
      try {
        const report = await dependencies.providerHealthCheck();
        return new Response(JSON.stringify(report), {
          status: report.status === "unavailable" ? 503 : 200,
          headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
        });
      } catch (error) {
        try { onError?.(error); } catch { /* Logging must not affect diagnostics. */ }
        return new Response(JSON.stringify({ error: "PROVIDER_HEALTH_CHECK_FAILED" }), {
          status: 503,
          headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
        });
      }
    }
    if (url.pathname === "/ready" && request.method === "GET") {
      let ready = false;
      try {
        ready = await dependencies.readinessCheck?.() ?? false;
      } catch (error) {
        ready = false;
        try {
          onError?.(error);
        } catch {
          // A failing logger must not turn a readiness failure into a server failure.
        }
      }
      return new Response(JSON.stringify({ status: ready ? "ready" : "not_ready" }), {
        status: ready ? 200 : 503,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        },
      });
    }
    return router(request);
  };
  return handler;
}


/** Adapts the shared Fetch handler to the hardened Node HTTP/1 listener. */
export function createRunnerNodeServer(
  dependencies: RunnerNodeRuntimeDependencies,
  httpOptions: NodeHttpAdapterOptions,
) {
  return createNodeHttpServer(
    createRunnerRequestHandler(dependencies, httpOptions.onError),
    httpOptions,
  );
}
