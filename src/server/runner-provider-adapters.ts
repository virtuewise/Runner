import type { MissionTerms } from "../domain/mission/types.ts";
import type { OutboxMessage, OutboxPublisher } from "../domain/mission/outbox-worker.ts";

type FetchLike = typeof fetch;

function httpsUrl(value: string, name: string): URL {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error(`${name} must be an absolute URL`); }
  if (url.protocol !== "https:" || url.username || url.password || url.hash)
    throw new Error(`${name} must be an HTTPS URL without credentials or fragment`);
  return url;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Uses an explicitly configured OSRM-compatible route service; missing coordinates fail closed. */
export function createOsrmDistanceEstimator(options: {
  readonly baseUrl: string;
  readonly fetchImpl?: FetchLike;
}) {
  const base = httpsUrl(options.baseUrl, "RUNNER_ROUTING_BASE_URL");
  const fetcher = options.fetchImpl ?? fetch;
  return async (terms: MissionTerms): Promise<number> => {
    const { pickup, destination } = terms;
    const coordinates = [
      pickup.longitude, pickup.latitude, destination.longitude, destination.latitude,
    ];
    if (coordinates.some(value => typeof value !== "number" || !Number.isFinite(value)) ||
        pickup.latitude! < -90 || pickup.latitude! > 90 ||
        destination.latitude! < -90 || destination.latitude! > 90 ||
        pickup.longitude! < -180 || pickup.longitude! > 180 ||
        destination.longitude! < -180 || destination.longitude! > 180)
      throw new Error("ROUTING_COORDINATES_REQUIRED");
    const routeUrl = new URL(
      `/route/v1/driving/${pickup.longitude},${pickup.latitude};${destination.longitude},${destination.latitude}`,
      base.origin,
    );
    routeUrl.searchParams.set("overview", "false");
    routeUrl.searchParams.set("alternatives", "false");
    routeUrl.searchParams.set("steps", "false");
    const response = await fetcher(routeUrl, {
      method: "GET",
      headers: { accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) throw new Error("ROUTING_PROVIDER_UNAVAILABLE");
    const payload: unknown = await response.json();
    if (!isRecord(payload) || payload.code !== "Ok" || !Array.isArray(payload.routes))
      throw new Error("ROUTING_PROVIDER_INVALID_RESPONSE");
    const route = payload.routes[0];
    if (!isRecord(route) || typeof route.distance !== "number" ||
        !Number.isFinite(route.distance) || route.distance <= 0 || route.distance > 2_000_000)
      throw new Error("ROUTING_DISTANCE_INVALID");
    return Math.ceil(route.distance);
  };
}

/** Uses HeiGIT OpenRouteService Directions V2; the API key is sent only in the Authorization header. */
export function createOpenRouteServiceDistanceEstimator(options: {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly fetchImpl?: FetchLike;
}) {
  const base = httpsUrl(options.baseUrl, "RUNNER_ROUTING_BASE_URL");
  const apiKey = options.apiKey.trim();
  if (!apiKey || apiKey.length > 8192) throw new Error("RUNNER_ROUTING_API_KEY is required");
  const endpoint = new URL("/openrouteservice/v2/directions/driving-car", base.origin);
  const fetcher = options.fetchImpl ?? fetch;

  return async (terms: MissionTerms): Promise<number> => {
    const { pickup, destination } = terms;
    const coordinates = [
      pickup.longitude, pickup.latitude, destination.longitude, destination.latitude,
    ];
    if (coordinates.some(value => typeof value !== "number" || !Number.isFinite(value)) ||
        pickup.latitude! < -90 || pickup.latitude! > 90 ||
        destination.latitude! < -90 || destination.latitude! > 90 ||
        pickup.longitude! < -180 || pickup.longitude! > 180 ||
        destination.longitude! < -180 || destination.longitude! > 180) {
      throw new Error("ROUTING_COORDINATES_REQUIRED");
    }

    const response = await fetcher(endpoint, {
      method: "POST",
      headers: {
        authorization: apiKey,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        coordinates: [
          [pickup.longitude, pickup.latitude],
          [destination.longitude, destination.latitude],
        ],
        instructions: false,
      }),
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) throw new Error("ROUTING_PROVIDER_UNAVAILABLE");
    const body = await response.text();
    if (body.length > 8_192) throw new Error("ROUTING_PROVIDER_RESPONSE_TOO_LARGE");
    let payload: unknown;
    try { payload = JSON.parse(body); } catch { throw new Error("ROUTING_PROVIDER_INVALID_RESPONSE"); }
    if (!isRecord(payload) || !Array.isArray(payload.routes)) {
      throw new Error("ROUTING_PROVIDER_INVALID_RESPONSE");
    }
    const route = payload.routes[0];
    const summary = isRecord(route) ? route.summary : undefined;
    const distance = isRecord(summary) ? summary.distance : undefined;
    if (typeof distance !== "number" || !Number.isFinite(distance) ||
        distance <= 0 || distance > 2_000_000) {
      throw new Error("ROUTING_DISTANCE_INVALID");
    }
    return Math.ceil(distance);
  };
}

/** External manifest screening is fail-closed: only an explicit approved=true response passes. */
export function createManifestScreeningAdapter(options: {
  readonly url: string;
  readonly bearerToken: string;
  readonly fetchImpl?: FetchLike;
}) {
  const endpoint = httpsUrl(options.url, "RUNNER_MANIFEST_SCREENING_URL");
  if (!options.bearerToken || options.bearerToken.length > 8192)
    throw new Error("RUNNER_MANIFEST_SCREENING_TOKEN is required");
  const fetcher = options.fetchImpl ?? fetch;
  return async (terms: MissionTerms): Promise<boolean> => {
    const response = await fetcher(endpoint, {
      method: "POST",
      headers: {
        authorization: `Bearer ${options.bearerToken}`,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        category: terms.category,
        description: terms.description,
        declaredValueMinor: terms.declaredValueMinor,
        currency: terms.currency,
        weightGrams: terms.weightGrams,
        pickup: { countryCode: terms.pickup.countryCode },
        destination: { countryCode: terms.destination.countryCode },
        requiredCapabilities: terms.requiredCapabilities,
      }),
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) return false;
    const body = await response.text();
    if (body.length > 8_192) throw new Error("MANIFEST_SCREENING_RESPONSE_TOO_LARGE");
    let payload: unknown;
    try { payload = JSON.parse(body); } catch { throw new Error("MANIFEST_SCREENING_INVALID_RESPONSE"); }
    return isRecord(payload) && payload.approved === true;
  };
}

export interface RealtimeOutboxDatabase {
  query(sql: string, values?: unknown[]): Promise<{ readonly rowCount: number | null }>;
}

/** Publishes outbox events to Supabase Realtime private topics through PostgreSQL. */
export function createSupabaseRealtimeOutboxPublisher(
  database: RealtimeOutboxDatabase,
): OutboxPublisher {
  return {
    async publish(message: OutboxMessage): Promise<void> {
      const topic = `runner:aggregate:${message.aggregateId}`;
      const payload = {
        messageId: message.id,
        aggregateId: message.aggregateId,
        eventType: message.eventType,
        payload: message.payload,
      };
      const result = await database.query(
        "select runner_internal.publish_realtime($1::jsonb, $2::text, $3::text)",
        [payload, message.eventType, topic],
      );
      if (result.rowCount !== 1) throw new Error("REALTIME_OUTBOX_PUBLISH_FAILED");
    },
  };
}
