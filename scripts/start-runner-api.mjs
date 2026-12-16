import { createRunnerPostgresPool } from "../src/server/postgres-pool.ts";
import { startSupabaseRunnerPostgresProcess } from "../src/server/supabase-runner-postgres-process.ts";
import { createExpoPushTransport } from "../src/server/expo-push-transport.ts";
import {
  createManifestScreeningAdapter,
  createOpenRouteServiceDistanceEstimator,
  createSupabaseRealtimeOutboxPublisher,
} from "../src/server/runner-provider-adapters.ts";

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function httpsOrigin(name) {
  const url = new URL(required(name));
  if (url.protocol !== "https:" || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash)
    throw new Error(`${name} must be a clean HTTPS origin`);
  return url.origin;
}

function parsePricingPolicies(raw) {
  let value;
  try { value = JSON.parse(raw); } catch { throw new Error("RUNNER_PRICING_POLICIES_JSON must be valid JSON"); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Pricing policies must be an object keyed by currency");
  const policies = new Map();
  for (const [currency, policy] of Object.entries(value)) {
    if (!policy || typeof policy !== "object" || Array.isArray(policy) ||
        policy.currency !== currency || !/^[A-Z]{3}$/.test(currency) ||
        typeof policy.version !== "string" || !policy.version.trim() ||
        ["baseMinor", "perKilometreMinor", "handlingMinor", "platformFeeBasisPoints", "runnerShareBasisPoints", "quoteValidityMinutes"]
          .some(key => !Number.isSafeInteger(policy[key]) || policy[key] < 0) ||
        policy.quoteValidityMinutes < 1 ||
        policy.baseMinor + policy.perKilometreMinor + policy.handlingMinor <= 0 ||
        policy.platformFeeBasisPoints + policy.runnerShareBasisPoints > 10_000)
      throw new Error(`Invalid pricing policy for ${currency}`);
    policies.set(currency, Object.freeze({ ...policy }));
  }
  if (policies.size === 0) throw new Error("At least one pricing policy is required");
  return policies;
}

const supabaseUrl = httpsOrigin("SUPABASE_URL");
const publicOrigin = httpsOrigin("RUNNER_API_PUBLIC_ORIGIN");
const routingBaseUrl = httpsOrigin("RUNNER_ROUTING_BASE_URL");
const routingHealthUrl = new URL(required("RUNNER_ROUTING_HEALTH_URL"));
if (routingHealthUrl.protocol !== "https:" || routingHealthUrl.username || routingHealthUrl.password || routingHealthUrl.hash)
  throw new Error("RUNNER_ROUTING_HEALTH_URL must be an HTTPS URL without credentials or fragment");
const routingApiKey = required("RUNNER_ROUTING_API_KEY");
const screeningUrl = required("RUNNER_MANIFEST_SCREENING_URL");
const screeningHealthUrl = new URL(required("RUNNER_MANIFEST_SCREENING_HEALTH_URL"));
if (screeningHealthUrl.protocol !== "https:" || screeningHealthUrl.username || screeningHealthUrl.password || screeningHealthUrl.hash)
  throw new Error("RUNNER_MANIFEST_SCREENING_HEALTH_URL must be an HTTPS URL without credentials or fragment");
const screeningToken = required("RUNNER_MANIFEST_SCREENING_TOKEN");
const pricingPolicies = parsePricingPolicies(required("RUNNER_PRICING_POLICIES_JSON"));
const pricingServiceActorId = required("RUNNER_PRICING_SERVICE_ACTOR_ID");
if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(pricingServiceActorId))
  throw new Error("RUNNER_PRICING_SERVICE_ACTOR_ID must be a UUID");

const databaseUrl = required("DATABASE_URL");
if (process.env.NODE_ENV === "production") {
  const databaseUsername = decodeURIComponent(new URL(databaseUrl).username).split(".")[0];
  if (databaseUsername !== "runner_api") {
    throw new Error("Production DATABASE_URL must use the dedicated runner_api database login");
  }
}
const pool = createRunnerPostgresPool({
  connectionString: databaseUrl,
  maxConnections: 5,
  applicationName: "runner-api",
  onError: error => console.error("Runner database pool error:", error.name),
});
const onError = error => console.error("Runner API error:", error instanceof Error ? error.name : "unknown");
const timeoutFetch = (url, signal) => fetch(url, { method: "GET", headers: { accept: "application/json" }, redirect: "error", signal });
const expoAccessToken = process.env.RUNNER_EXPO_ACCESS_TOKEN?.trim() || undefined;
if (expoAccessToken && expoAccessToken.length > 1024) throw new Error("RUNNER_EXPO_ACCESS_TOKEN is too long");

const processHandle = await startSupabaseRunnerPostgresProcess({
  pool,
  host: process.env.HOST?.trim() || "0.0.0.0",
  port: Number(process.env.PORT || "8080"),
  supabaseUrl,
  audience: "authenticated",
  mission: {
    pricingPolicy: terms => {
      const policy = pricingPolicies.get(terms.currency);
      if (!policy) throw new Error("PRICING_CURRENCY_NOT_CONFIGURED");
      return policy;
    },
    estimateDistanceMetres: createOpenRouteServiceDistanceEstimator({ baseUrl: routingBaseUrl, apiKey: routingApiKey }),
    screenManifest: createManifestScreeningAdapter({ url: screeningUrl, bearerToken: screeningToken }),
    pricingServiceActorId,
  },
  outboxPublisher: createSupabaseRealtimeOutboxPublisher(pool),
  pushTransport: createExpoPushTransport(expoAccessToken ? { accessToken: expoAccessToken } : {}),
  http: { publicOrigin },
  onError,
  providers: [
    {
      id: "supabase-identity",
      capability: "identity",
      healthCheck: async signal => {
        const response = await timeoutFetch(new URL("/auth/v1/.well-known/jwks.json", supabaseUrl), signal);
        return response.ok ? "ready" : "unavailable";
      },
    },
    {
      id: "runner-pricing-policy",
      capability: "pricing",
      healthCheck: async () => pricingPolicies.size > 0 ? "ready" : "unavailable",
    },
    {
      id: "runner-routing",
      capability: "routing",
      healthCheck: async signal => {
        const response = await fetch(routingHealthUrl, {
          method: "OPTIONS",
          headers: {
            authorization: routingApiKey,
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
        const response = await fetch(screeningHealthUrl, {
          method: "GET",
          headers: { authorization: `Bearer ${screeningToken}`, accept: "application/json" },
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
        const result = await pool.query("select to_regprocedure('runner_internal.publish_realtime(jsonb,text,text)') is not null and has_function_privilege(current_user, 'runner_internal.publish_realtime(jsonb,text,text)', 'EXECUTE') as available");
        return result.rows[0]?.available === true ? "ready" : "unavailable";
      },
    },
  ],
  requiredProviderCapabilities: ["identity", "pricing", "routing", "manifest-screening", "notifications"],
});

console.info("Runner API listening", { host: process.env.HOST?.trim() || "0.0.0.0", port: Number(process.env.PORT || "8080") });
void processHandle;
