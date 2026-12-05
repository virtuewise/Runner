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
import type { OperationsPrincipal } from "../domain/mission/network-operations-queries.ts";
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
  readonly now?: () => string;
  readonly createId?: () => string;
}

/**
 * Composes one verified bearer authenticator across mission, operations and custody
 * handlers, then mounts the router on the bounded Node HTTP adapter.
 *
 * Database repositories, private custody storage, pricing/screening providers and
 * the cryptographic token verifier remain explicit host-supplied dependencies.
 */
export function createRunnerNodeServer(
  dependencies: RunnerNodeRuntimeDependencies,
  httpOptions: NodeHttpAdapterOptions,
) {
  const now = dependencies.now ?? (() => new Date().toISOString());
  const createId = dependencies.createId ?? (() => globalThis.crypto.randomUUID());
  const authenticate = createBearerAuthenticator(dependencies.accessTokenVerifier, {
    ...dependencies.bearerAuthentication,
    nowSeconds: dependencies.bearerAuthentication.nowSeconds ??
      (() => Math.floor(Date.parse(now()) / 1000)),
  });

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

  const router = createRunnerApiRouter({ missionApi, operations, custody });
  return createNodeHttpServer(router, httpOptions);
}
