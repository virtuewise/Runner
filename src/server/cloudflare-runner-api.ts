import {
  createPostgresReadinessProbe,
  createRunnerPostgresPool,
} from "./postgres-pool.ts";
import { createRunnerPostgresComposition } from "./postgres-composition.ts";
import type { PricingPolicy } from "../domain/mission/index.ts";
import { createSupabaseAuthentication } from "./supabase-authentication.ts";
import { createRunnerRequestHandler } from "./runner-node-runtime.ts";
import { createProviderRegistry, type ProviderHealthReport } from "./provider-runtime.ts";
import {
  createManifestScreeningAdapter,
  createOpenRouteServiceDistanceEstimator,
  createSupabaseRealtimeOutboxPublisher,
} from "./runner-provider-adapters.ts";
import { processOutboxBatch } from "../domain/mission/outbox-worker.ts";
import { DEFAULT_OUTBOX_POLICY } from "./outbox-worker-runtime.ts";
import { DEFAULT_PUSH_DELIVERY_POLICY } from "../domain/mission/push-notifications.ts";
import {
  DEFAULT_RUNNER_LOCATION_RETENTION_POLICY,
  purgeExpiredRunnerLocations,
} from "../domain/mission/location-retention.ts";
import { createPostgresRunnerLocationRetentionStore } from "../domain/mission/postgres-runner-location-retention.ts";
import { createExpoPushTransport } from "./expo-push-transport.ts";
import { runPushDeliveryOnce } from "./push-delivery-worker-runtime.ts";

const MAX_REQUEST_BODY_BYTES = 1_048_576;
const PROVIDER_HEALTH_CACHE_MS = 15_000;
const EDGE_OUTBOX_POLICY = Object.freeze({ ...DEFAULT_OUTBOX_POLICY, batchSize: 5 });
const EDGE_RETENTION_POLICY = Object.freeze({
  ...DEFAULT_RUNNER_LOCATION_RETENTION_POLICY,
  batchSize: 100,
});
const EDGE_PUSH_POLICY = Object.freeze({ ...DEFAULT_PUSH_DELIVERY_POLICY, batchSize: 10 });

interface HyperdriveBinding {
  readonly connectionString: string;
}

export interface RunnerCloudflareEnv {
  readonly RUNNER_DB: HyperdriveBinding;
  readonly SUPABASE_URL: string;
  readonly RUNNER_ROUTING_BASE_URL: string;
  readonly RUNNER_ROUTING_HEALTH_URL: string;
  readonly RUNNER_ROUTING_API_KEY: string;
  readonly RUNNER_MANIFEST_SCREENING_URL: string;
  readonly RUNNER_MANIFEST_SCREENING_HEALTH_URL: string;
  readonly RUNNER_MANIFEST_SCREENING_TOKEN: string;
  readonly RUNNER_PRICING_POLICIES_JSON: string;
  readonly RUNNER_PRICING_SERVICE_ACTOR_ID: string;
  /** Optional Expo enhanced-security access token; server-side only. */
  readonly RUNNER_EXPO_ACCESS_TOKEN?: string;
}

export interface RunnerCloudflareExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

interface RunnerCloudflareRuntime {
  readonly handler: (request: Request) => Promise<Response>;
  readonly flushOutbox: () => Promise<void>;
  readonly runMaintenance: () => Promise<void>;
  readonly dispose?: () => Promise<void>;
}

type RuntimeFactory = () => Promise<RunnerCloudflareRuntime>;

interface RunnerCloudflareConfig {
  readonly connectionString: string;
  readonly supabaseUrl: string;
  readonly routingBaseUrl: string;
  readonly routingHealthUrl: URL;
  readonly routingApiKey: string;
  readonly screeningUrl: string;
  readonly screeningHealthUrl: URL;
  readonly screeningToken: string;
  readonly pricingPolicies: ReadonlyMap<string, PricingPolicy>;
  readonly pricingServiceActorId: string;
  readonly authentication: ReturnType<typeof createSupabaseAuthentication>;
}

let cachedConfigKey: string | undefined;
let cachedConfig: RunnerCloudflareConfig | undefined;
let cachedProviderHealth: {
  readonly key: string;
  readonly expiresAt: number;
  readonly report: ProviderHealthReport;
} | undefined;
const verifiedApiRoleConnections = new Set<string>();

function reportError(error: unknown): void {
  const name = error instanceof Error ? error.name : "unknown";
  console.error("Runner edge runtime error:", name);
}

function required(value: string | undefined, name: string): string {
  const resolved = value?.trim();
  if (!resolved) throw new Error(`Missing required environment value: ${name}`);
  return resolved;
}

function httpsOrigin(value: string | undefined, name: string): string {
  const raw = required(value, name);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${name} must be an absolute HTTPS origin`);
  }
  if (url.protocol !== "https:" || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash) {
    throw new Error(`${name} must be a clean HTTPS origin`);
  }
  return url.origin;
}

function httpsEndpoint(value: string | undefined, name: string): URL {
  const raw = required(value, name);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${name} must be an absolute HTTPS URL`);
  }
  if (url.protocol !== "https:" || url.username || url.password || url.hash) {
    throw new Error(`${name} must be an HTTPS URL without credentials or fragment`);
  }
  return url;
}

function parsePricingPolicies(raw: string): Map<string, PricingPolicy> {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error("RUNNER_PRICING_POLICIES_JSON must be valid JSON");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Pricing policies must be an object keyed by currency");
  }

  const policies = new Map<string, PricingPolicy>();
  for (const [currency, candidate] of Object.entries(value)) {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
      throw new Error(`Invalid pricing policy for ${currency}`);
    }
    const policy = candidate as Record<string, unknown>;
    const integerKeys = [
      "baseMinor",
      "perKilometreMinor",
      "handlingMinor",
      "platformFeeBasisPoints",
      "runnerShareBasisPoints",
      "quoteValidityMinutes",
    ];
    if (policy.currency !== currency || !/^[A-Z]{3}$/.test(currency) ||
        typeof policy.version !== "string" || !policy.version.trim() ||
        integerKeys.some(key => !Number.isSafeInteger(policy[key]) || Number(policy[key]) < 0) ||
        Number(policy.quoteValidityMinutes) < 1 ||
        Number(policy.baseMinor) + Number(policy.perKilometreMinor) + Number(policy.handlingMinor) <= 0 ||
        Number(policy.platformFeeBasisPoints) + Number(policy.runnerShareBasisPoints) > 10_000) {
      throw new Error(`Invalid pricing policy for ${currency}`);
    }
    policies.set(currency, Object.freeze({
      currency,
      version: policy.version,
      baseMinor: Number(policy.baseMinor),
      perKilometreMinor: Number(policy.perKilometreMinor),
      handlingMinor: Number(policy.handlingMinor),
      platformFeeBasisPoints: Number(policy.platformFeeBasisPoints),
      runnerShareBasisPoints: Number(policy.runnerShareBasisPoints),
      quoteValidityMinutes: Number(policy.quoteValidityMinutes),
    }));
  }
  if (policies.size === 0) throw new Error("At least one pricing policy is required");
  return policies;
}

async function timeoutFetch(url: URL, signal: AbortSignal): Promise<Response> {
  return fetch(url, {
    method: "GET",
    headers: { accept: "application/json" },
    redirect: "error",
    signal,
  });
}

function loadStaticConfig(env: RunnerCloudflareEnv): RunnerCloudflareConfig {
  const connectionString = required(env.RUNNER_DB?.connectionString, "RUNNER_DB Hyperdrive binding");
  const supabaseUrl = httpsOrigin(env.SUPABASE_URL, "SUPABASE_URL");
  const routingBaseUrl = httpsOrigin(env.RUNNER_ROUTING_BASE_URL, "RUNNER_ROUTING_BASE_URL");
  const routingHealthUrl = httpsEndpoint(env.RUNNER_ROUTING_HEALTH_URL, "RUNNER_ROUTING_HEALTH_URL");
  const routingApiKey = required(env.RUNNER_ROUTING_API_KEY, "RUNNER_ROUTING_API_KEY");
  const screeningUrl = required(env.RUNNER_MANIFEST_SCREENING_URL, "RUNNER_MANIFEST_SCREENING_URL");
  const screeningHealthUrl = httpsEndpoint(
    env.RUNNER_MANIFEST_SCREENING_HEALTH_URL,
    "RUNNER_MANIFEST_SCREENING_HEALTH_URL",
  );
  const screeningToken = required(env.RUNNER_MANIFEST_SCREENING_TOKEN, "RUNNER_MANIFEST_SCREENING_TOKEN");
  const pricingPoliciesRaw = required(env.RUNNER_PRICING_POLICIES_JSON, "RUNNER_PRICING_POLICIES_JSON");
  const pricingServiceActorId = required(
    env.RUNNER_PRICING_SERVICE_ACTOR_ID,
    "RUNNER_PRICING_SERVICE_ACTOR_ID",
  );
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(pricingServiceActorId)) {
    throw new Error("RUNNER_PRICING_SERVICE_ACTOR_ID must be a UUID");
  }

  const configKey = [
    connectionString,
    supabaseUrl,
    routingBaseUrl,
    routingHealthUrl.toString(),
    routingApiKey,
    screeningUrl,
    screeningHealthUrl.toString(),
    screeningToken,
    pricingPoliciesRaw,
    pricingServiceActorId,
  ].join("\0");

  if (cachedConfig && cachedConfigKey === configKey) {
    return cachedConfig;
  }

  const pricingPolicies = parsePricingPolicies(pricingPoliciesRaw);
  const authentication = createSupabaseAuthentication({
    supabaseUrl,
    audience: "authenticated",
  });

  cachedConfig = {
    connectionString,
    supabaseUrl,
    routingBaseUrl,
    routingHealthUrl,
    routingApiKey,
    screeningUrl,
    screeningHealthUrl,
    screeningToken,
    pricingPolicies,
    pricingServiceActorId,
    authentication,
  };
  cachedConfigKey = configKey;
  return cachedConfig;
}

async function createRuntime(env: RunnerCloudflareEnv): Promise<RunnerCloudflareRuntime> {
  const config = loadStaticConfig(env);
  // Create a request-scoped pool so Hyperdrive sockets are never shared across
  // separate Workers request I/O contexts.
  const pool = createRunnerPostgresPool({
    connectionString: config.connectionString,
    ssl: false,
    tlsTerminatedByTrustedProxy: true,
    keepAlive: false,
    maxConnections: 1,
    connectionTimeoutMs: 5_000,
    idleTimeoutMs: 1_000,
    statementTimeoutMs: 15_000,
    queryTimeoutMs: 20_000,
    applicationName: "runner-api-edge",
    onError: reportError,
  });

  try {
    if (!verifiedApiRoleConnections.has(config.connectionString)) {
      const databaseIdentity = await pool.query("select current_user as database_role");
      if (databaseIdentity.rows[0]?.database_role !== "runner_api") {
        throw new Error("RUNNER_API_DATABASE_ROLE_REQUIRED");
      }
      verifiedApiRoleConnections.add(config.connectionString);
    }

    const composition = createRunnerPostgresComposition(pool, {
      mission: {
        pricingPolicy: terms => {
          const policy = config.pricingPolicies.get(terms.currency);
          if (!policy) throw new Error("PRICING_CURRENCY_NOT_CONFIGURED");
          return policy;
        },
        estimateDistanceMetres: createOpenRouteServiceDistanceEstimator({
          baseUrl: config.routingBaseUrl,
          apiKey: config.routingApiKey,
        }),
        screenManifest: createManifestScreeningAdapter({
          url: config.screeningUrl,
          bearerToken: config.screeningToken,
        }),
        pricingServiceActorId: config.pricingServiceActorId,
      },
    });
    const outboxPublisher = createSupabaseRealtimeOutboxPublisher(pool);
    const pushTransport = createExpoPushTransport({
      ...(env.RUNNER_EXPO_ACCESS_TOKEN ? { accessToken: env.RUNNER_EXPO_ACCESS_TOKEN } : {}),
    });
    const providerRegistry = createProviderRegistry({
      providers: [
        {
          id: "supabase-identity",
          capability: "identity",
          healthCheck: async signal => {
            const response = await timeoutFetch(
              new URL("/auth/v1/.well-known/jwks.json", config.supabaseUrl),
              signal,
            );
            return response.ok ? "ready" : "unavailable";
          },
        },
        {
          id: "runner-pricing-policy",
          capability: "pricing",
          healthCheck: async () => config.pricingPolicies.size > 0 ? "ready" : "unavailable",
        },
        {
          id: "runner-routing",
          capability: "routing",
          healthCheck: async signal => {
            const response = await fetch(config.routingHealthUrl, {
              method: "OPTIONS",
              headers: {
                authorization: config.routingApiKey,
                "access-control-request-method": "POST",
                "access-control-request-headers": "authorization,content-type",
              },
              redirect: "error",
              signal,
            });
            const remainingHeader = response.headers.get("x-ratelimit-remaining");
            const remaining = remainingHeader === null ? null : Number(remainingHeader);
            return response.ok && (remaining === null || (Number.isFinite(remaining) && remaining > 0))
              ? "ready"
              : "unavailable";
          },
        },
        {
          id: "manifest-screening",
          capability: "manifest-screening",
          healthCheck: async signal => {
            const response = await fetch(config.screeningHealthUrl, {
              method: "GET",
              headers: {
                authorization: `Bearer ${config.screeningToken}`,
                accept: "application/json",
              },
              redirect: "error",
              signal,
            });
            return response.ok ? "ready" : "unavailable";
          },
        },
        {
          id: "supabase-realtime",
          capability: "notifications",
          healthCheck: async () => {
            const result = await pool.query(
              "select to_regprocedure('runner_internal.publish_realtime(jsonb,text,text)') is not null and has_function_privilege(current_user, 'runner_internal.publish_realtime(jsonb,text,text)', 'EXECUTE') as available",
            );
            return result.rows[0]?.available === true ? "ready" : "unavailable";
          },
        },
      ],
      requiredCapabilities: [
        "identity",
        "pricing",
        "routing",
        "manifest-screening",
        "notifications",
      ],
      probeTimeoutMs: 2_000,
    });

    const providerHealthCheck = async (): Promise<ProviderHealthReport> => {
      const healthKey = cachedConfigKey ?? config.connectionString;
      if (cachedProviderHealth && cachedProviderHealth.key === healthKey &&
          cachedProviderHealth.expiresAt > Date.now()) {
        return cachedProviderHealth.report;
      }
      const report = await providerRegistry.checkHealth();
      cachedProviderHealth = {
        key: healthKey,
        expiresAt: Date.now() + PROVIDER_HEALTH_CACHE_MS,
        report,
      };
      return report;
    };
    const readinessCheck = async (): Promise<boolean> => {
      const [roleResult, databaseReady, providers] = await Promise.all([
        pool.query<{ database_role: string }>("select current_user as database_role")
          .then(result => result.rows[0]?.database_role === "runner_api")
          .catch(() => false),
        createPostgresReadinessProbe(pool, reportError)(),
        providerHealthCheck(),
      ]);
      return roleResult && databaseReady && providers.status !== "unavailable";
    };
    const handler = createRunnerRequestHandler({
      accessTokenVerifier: config.authentication.accessTokenVerifier,
      bearerAuthentication: config.authentication.bearerAuthentication,
      mission: composition.missionApi,
      operations: composition.operationsApi,
      custody: composition.custodyApi,
      outboxOperations: composition.outboxOperationsStore,
      push: composition.pushApi,
      readinessCheck,
      providerHealthCheck,
    }, reportError);

    const flushOutbox = async () => {
      await processOutboxBatch({
        store: composition.outboxStore,
        publisher: outboxPublisher,
        policy: EDGE_OUTBOX_POLICY,
        now: new Date().toISOString(),
      });
    };
    const runMaintenance = async () => {
      const now = new Date().toISOString();
      await Promise.all([
        processOutboxBatch({
          store: composition.outboxStore,
          publisher: outboxPublisher,
          policy: EDGE_OUTBOX_POLICY,
          now,
        }),
        purgeExpiredRunnerLocations({
          store: createPostgresRunnerLocationRetentionStore(pool),
          now,
          policy: EDGE_RETENTION_POLICY,
        }),
      ]);
      // Publishing the outbox triggers Supabase push enqueueing; deliver in the same run.
      await runPushDeliveryOnce({
        store: composition.pushDeliveries,
        transport: pushTransport,
        now: new Date().toISOString(),
        policy: EDGE_PUSH_POLICY,
      });
    };
    const dispose = async () => {
      await pool.end().catch(reportError);
    };

    return { handler, flushOutbox, runMaintenance, dispose };
  } catch (error) {
    await pool.end().catch(reportError);
    throw error;
  }
}

function sanitizeRequestHeaders(source: Headers): Headers {
  const headers = new Headers(source);
  const hopByHop = new Set([
    "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
    "t" + "e", "trailer", "transfer-encoding", "upgrade",
  ]);
  for (const name of Array.from(headers.keys())) {
    if (name === "host" || name === "forwarded" || name === "x-real-ip" ||
        name.startsWith("x-forwarded-") || name === "content-length" || hopByHop.has(name)) {
      headers.delete(name);
    }
  }
  return headers;
}

async function readBoundedRequest(request: Request): Promise<Request | Response> {
  const method = request.method.toUpperCase();
  const declaredLength = request.headers.get("content-length");
  if (method === "GET" || method === "HEAD") {
    if (request.body !== null || (declaredLength !== null && declaredLength !== "0")) {
      return new Response(JSON.stringify({ error: "REQUEST_BODY_NOT_ALLOWED" }), {
        status: 400,
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
      });
    }
    return new Request(request, {
      headers: sanitizeRequestHeaders(request.headers),
      signal: request.signal,
      redirect: "error",
    });
  }

  if (declaredLength !== null) {
    if (!/^(0|[1-9][0-9]*)$/.test(declaredLength)) {
      return new Response(JSON.stringify({ error: "INVALID_CONTENT_LENGTH" }), {
        status: 400,
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
      });
    }
    if (Number(declaredLength) > MAX_REQUEST_BODY_BYTES) {
      return new Response(JSON.stringify({ error: "PAYLOAD_TOO_LARGE" }), {
        status: 413,
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
      });
    }
  }

  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  if (reader) {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > MAX_REQUEST_BODY_BYTES) {
          await reader.cancel();
          return new Response(JSON.stringify({ error: "PAYLOAD_TOO_LARGE" }), {
            status: 413,
            headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
          });
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
  }

  let body: Uint8Array | undefined;
  if (totalBytes > 0) {
    body = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      body.set(chunk, offset);
      offset += chunk.byteLength;
    }
  }
  const requestBody = body === undefined
    ? undefined
    : body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer;
  return new Request(request.url, {
    method,
    headers: sanitizeRequestHeaders(request.headers),
    ...(requestBody === undefined ? {} : { body: requestBody }),
    redirect: "error",
    signal: request.signal,
  });
}

export async function handleRunnerCloudflareFetch(
  request: Request,
  getRuntime: RuntimeFactory,
  context: RunnerCloudflareExecutionContext,
  onError: (error: unknown) => void = reportError,
): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/health" && request.method === "GET") {
    return new Response(JSON.stringify({
      data: { status: "ok" },
      requestId: globalThis.crypto.randomUUID(),
    }), {
      status: 200,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
    });
  }

  // Long-lived SSE requests exceed the Workers Free 10ms CPU budget over
  // repeated polling cycles. Mobile uses durable event replay + 10s snapshots.
  if (request.method === "GET" && /^\/v1\/missions\/[^/]+\/events\/stream$/.test(url.pathname)) {
    return new Response(JSON.stringify({ error: "EVENT_STREAMING_DISABLED_ON_FREE_RUNTIME" }), {
      status: 501,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "retry-after": "30",
      },
    });
  }

  let bounded: Request | Response;
  try {
    bounded = await readBoundedRequest(request);
  } catch (error) {
    try { onError(error); } catch { /* Logging must not affect the response. */ }
    return new Response(JSON.stringify({ error: "INVALID_REQUEST_BODY" }), {
      status: 400,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
    });
  }
  if (bounded instanceof Response) return bounded;

  let runtime: RunnerCloudflareRuntime;
  try {
    runtime = await getRuntime();
  } catch (error) {
    try { onError(error); } catch { /* Logging must not affect the fail-closed response. */ }
    if (url.pathname === "/ready") {
      return new Response(JSON.stringify({ status: "not_ready" }), {
        status: 503,
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
      });
    }
    return new Response(JSON.stringify({ error: "SERVICE_NOT_READY" }), {
      status: 503,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
    });
  }

  let disposeScheduled = false;
  try {
    const response = await runtime.handler(bounded);
    if (request.method !== "GET" && request.method !== "HEAD") {
      disposeScheduled = true;
      context.waitUntil(
        runtime.flushOutbox()
          .catch(error => {
            try { onError(error); } catch { /* Logging must not affect delivery. */ }
          })
          .finally(() => runtime.dispose?.().catch(error => {
            try { onError(error); } catch { /* Disposal errors must not surface. */ }
          })),
      );
    }
    return response;
  } catch (error) {
    try { onError(error); } catch { /* Logging must not affect the response. */ }
    return new Response(JSON.stringify({ error: "INTERNAL_ERROR" }), {
      status: 500,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
    });
  } finally {
    if (!disposeScheduled) {
      await runtime.dispose?.().catch(error => {
        try { onError(error); } catch { /* Disposal errors must not surface. */ }
      });
    }
  }
}

export default {
  fetch(
    request: Request,
    env: RunnerCloudflareEnv,
    context: RunnerCloudflareExecutionContext,
  ): Promise<Response> {
    return handleRunnerCloudflareFetch(request, () => createRuntime(env), context);
  },

  async scheduled(
    _controller: unknown,
    env: RunnerCloudflareEnv,
    context: RunnerCloudflareExecutionContext,
  ): Promise<void> {
    let runtime: RunnerCloudflareRuntime | undefined;
    try {
      runtime = await createRuntime(env);
      const activeRuntime = runtime;
      context.waitUntil(
        activeRuntime.runMaintenance()
          .catch(reportError)
          .finally(() => activeRuntime.dispose?.().catch(reportError)),
      );
    } catch (error) {
      await runtime?.dispose?.().catch(reportError);
      reportError(error);
    }
  },
};
