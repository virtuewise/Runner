import {
  attachQuote, calculateQuote, createMission, publishMission,
  type CommandContext, type Mission, type MissionQuote, type MissionRepository,
  type MissionTerms, type PricingPolicy,
} from "../domain/mission/index.ts";

export interface AuthenticatedPrincipal {
  readonly actorId: string;
  readonly role: CommandContext["actorRole"];
}
export interface MissionApiDependencies {
  readonly repository: MissionRepository;
  readonly authenticate: (request: Request) => Promise<AuthenticatedPrincipal | null>;
  readonly pricingPolicy: (terms: MissionTerms) => PricingPolicy;
  readonly estimateDistanceMetres: (terms: MissionTerms) => Promise<number>;
  readonly screenManifest: (terms: MissionTerms) => Promise<boolean>;
  readonly pricingServiceActorId: string;
  readonly now?: () => string;
  readonly newId?: () => string;
}
interface ApiError {
  readonly error: { readonly code: string; readonly message: string; readonly requestId: string };
}
interface ApiSuccess {
  readonly data: unknown;
  readonly requestId: string;
}
class ApiFault extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
type JsonRecord = Record<string, unknown>;

function response(status: number, body: unknown, headers?: HeadersInit): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}
function fail(status: number, code: string, message: string, requestId: string): Response {
  const body: ApiError = { error: { code, message, requestId } };
  return response(status, body);
}
function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isAddress(value: unknown): value is MissionTerms["pickup"] {
  if (!isRecord(value)) return false;
  return typeof value.countryCode === "string" && /^[A-Z]{2}$/.test(value.countryCode) &&
    typeof value.locality === "string" && value.locality.trim().length > 0 &&
    typeof value.addressLine === "string" && value.addressLine.trim().length > 0 &&
    (value.latitude === undefined || (typeof value.latitude === "number" && Number.isFinite(value.latitude) && value.latitude >= -90 && value.latitude <= 90)) &&
    (value.longitude === undefined || (typeof value.longitude === "number" && Number.isFinite(value.longitude) && value.longitude >= -180 && value.longitude <= 180));
}
function parseTerms(value: unknown): MissionTerms | null {
  if (!isRecord(value) || !isAddress(value.pickup) || !isAddress(value.destination)) return null;
  const categories = ["document", "parcel", "retail_collection", "other"];
  const vehicleClasses = ["foot", "bicycle", "motorcycle", "car", "van"];
  if (typeof value.category !== "string" || !categories.includes(value.category) ||
      typeof value.description !== "string" || value.description.trim().length < 3 || value.description.length > 2000 ||
      typeof value.currency !== "string" || !/^[A-Z]{3}$/.test(value.currency) ||
      !Number.isSafeInteger(value.declaredValueMinor) || Number(value.declaredValueMinor) < 0 ||
      !Number.isSafeInteger(value.weightGrams) || Number(value.weightGrams) < 0 ||
      !Array.isArray(value.requiredCapabilities) || value.requiredCapabilities.length > 20 ||
      value.requiredCapabilities.some((item) => typeof item !== "string" || item.length > 80) ||
      (value.requiredVehicleClass !== undefined && (typeof value.requiredVehicleClass !== "string" || !vehicleClasses.includes(value.requiredVehicleClass)))) return null;
  return {
    category: value.category as MissionTerms["category"],
    description: value.description.trim(),
    currency: value.currency,
    declaredValueMinor: Number(value.declaredValueMinor),
    weightGrams: Number(value.weightGrams),
    pickup: value.pickup,
    destination: value.destination,
    requiredCapabilities: value.requiredCapabilities as string[],
    ...(typeof value.requiredVehicleClass === "string" ? { requiredVehicleClass: value.requiredVehicleClass as NonNullable<MissionTerms["requiredVehicleClass"]> } : {}),
    // This is set only after the server-side screening dependency approves the manifest.
    prohibitedItemScreeningPassed: false,
  };
}
async function readBoundedText(request: Request, maxBytes: number): Promise<string> {
  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null && /^(0|[1-9][0-9]*)$/.test(declaredLength) && Number(declaredLength) > maxBytes) {
    throw new ApiFault(413, "PAYLOAD_TOO_LARGE", "Request exceeds the allowed size.");
  }
  const reader = request.body?.getReader();
  if (!reader) {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > maxBytes) {
      throw new ApiFault(413, "PAYLOAD_TOO_LARGE", "Request exceeds the allowed size.");
    }
    return raw;
  }
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new ApiFault(413, "PAYLOAD_TOO_LARGE", "Request exceeds the allowed size.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(combined);
}

async function hash(rawBody: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(rawBody));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
function context(principal: AuthenticatedPrincipal, idempotencyKey: string, now: string, eventId: string, role = principal.role, actorId = principal.actorId): CommandContext {
  return { actorId, actorRole: role, occurredAt: now, eventId, idempotencyKey };
}
function domainFault(result: { readonly error: { readonly code: string; readonly message: string } }): ApiFault {
  const status = result.error.code === "FORBIDDEN" ? 403 :
    result.error.code === "VERSION_CONFLICT" || result.error.code === "IDEMPOTENCY_CONFLICT" ? 409 :
    result.error.code === "INELIGIBLE_RUNNER" ? 422 : 400;
  return new ApiFault(status, result.error.code, result.error.message);
}
function versionHeader(request: Request): number | null {
  const header = request.headers.get("if-match");
  if (!header) return null;
  const value = header.trim().startsWith("W/") ? header.trim().slice(2) : header.trim();
  const unquoted = value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value;
  if (!/^[0-9]+$/.test(unquoted)) return null;
  const parsed = Number(unquoted);
  return Number.isSafeInteger(parsed) ? parsed : null;
}
function idempotencyKey(request: Request): string | null {
  const value = request.headers.get("idempotency-key");
  return value && /^[A-Za-z0-9._:-]{16,128}$/.test(value) ? value : null;
}
function authorizedToRead(mission: Mission, principal: AuthenticatedPrincipal): boolean {
  return mission.requesterId === principal.actorId || mission.assignedRunnerId === principal.actorId ||
    principal.role === "dispatcher" || principal.role === "trust_operator";
}

export function createMissionApi(deps: MissionApiDependencies): (request: Request) => Promise<Response> {
  const now = deps.now ?? (() => new Date().toISOString());
  const newId = deps.newId ?? (() => globalThis.crypto.randomUUID());

  return async (request: Request): Promise<Response> => {
    const requestId = newId();
    try {
      const url = new URL(request.url);
      if (request.method === "GET" && url.pathname === "/health") {
        return response(200, { data: { status: "ok" }, requestId });
      }
      const principal = await deps.authenticate(request);
      if (!principal) return fail(401, "UNAUTHENTICATED", "Authentication is required.", requestId);
      if (!principal.actorId || !["requester", "runner", "dispatcher", "trust_operator"].includes(principal.role)) {
        return fail(403, "INVALID_PRINCIPAL", "The authenticated identity is not authorized for this API.", requestId);
      }

      if (request.method === "GET" && url.pathname === "/v1/missions") {
        if (principal.role !== "requester") {
          return fail(403, "FORBIDDEN", "Only requester accounts can list their missions.", requestId);
        }
        const rawLimit = url.searchParams.get("limit");
        const limit = rawLimit === null ? 50 : Number(rawLimit);
        if ((rawLimit !== null && !/^[1-9][0-9]*$/.test(rawLimit)) || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
          return fail(400, "INVALID_LIMIT", "Limit must be an integer between 1 and 100.", requestId);
        }
        const missions = await deps.repository.unitOfWork.run((tx) => tx.listMissionsByRequester(principal.actorId, limit));
        return response(200, { data: missions, requestId });
      }

      if (request.method === "POST" && url.pathname === "/v1/missions") {
        if (principal.role !== "requester") return fail(403, "FORBIDDEN", "Only requester accounts can create missions.", requestId);
        const key = idempotencyKey(request);
        if (!key) return fail(400, "IDEMPOTENCY_KEY_REQUIRED", "Provide a valid Idempotency-Key header.", requestId);
        const raw = await readBoundedText(request, 32_768);
        let payload: unknown;
        try { payload = JSON.parse(raw); } catch { return fail(400, "INVALID_JSON", "Request body must be valid JSON.", requestId); }
        const terms = isRecord(payload) ? parseTerms(payload.terms) : null;
        if (!terms) return fail(400, "INVALID_MISSION_TERMS", "Mission terms are incomplete or invalid.", requestId);
        const requestHash = await hash(raw);
        if (deps.repository.findIdempotency) {
          const prior = await deps.repository.findIdempotency({
            actorId: principal.actorId, scope: "mission.create", key, requestHash,
          });
          if (prior?.kind === "replay") return response(prior.responseStatus, prior.responseBody);
          if (prior?.kind === "conflict") return fail(409, "IDEMPOTENCY_KEY_REUSED", "This key was already used with a different or incomplete request.", requestId);
        }
        if (!await deps.screenManifest(terms)) return fail(422, "MANIFEST_SCREENING_REQUIRED", "The manifest has not passed the required item and regulatory screening.", requestId);
        const screenedTerms: MissionTerms = { ...terms, prohibitedItemScreeningPassed: true };
        return await deps.repository.unitOfWork.run(async (tx) => {
          const claim = await tx.claimIdempotency({ actorId: principal.actorId, scope: "mission.create", key, requestHash });
          if (claim.kind === "replay") return response(claim.responseStatus, claim.responseBody);
          if (claim.kind === "conflict") return fail(409, "IDEMPOTENCY_KEY_REUSED", "This key was already used with a different or incomplete request.", requestId);
          const result = createMission({ id: newId(), requesterId: principal.actorId, terms: screenedTerms, context: context(principal, key, now(), newId()) });
          if (!result.ok) throw domainFault(result);
          await tx.insertMission(result.value);
          await tx.appendEvents(result.events);
          const body: ApiSuccess = { data: result.value, requestId };
          await tx.completeIdempotency({ actorId: principal.actorId, scope: "mission.create", key, responseStatus: 201, responseBody: body });
          return response(201, body, { location: `/v1/missions/${result.value.id}`, etag: `"${result.value.version}"` });
        });
      }

      const missionMatch = url.pathname.match(/^\/v1\/missions\/([0-9a-f-]{36})(?:\/(quote|publish))?$/i);
      if (missionMatch && request.method === "GET" && !missionMatch[2]!) {
        const mission = await deps.repository.unitOfWork.run((tx) => tx.loadMission(missionMatch[1]!));
        if (!mission || !authorizedToRead(mission, principal)) return fail(404, "MISSION_NOT_FOUND", "Mission was not found.", requestId);
        return response(200, { data: mission, requestId }, { etag: `"${mission.version}"` });
      }

      if (missionMatch && request.method === "POST" && (missionMatch[2]! === "quote" || missionMatch[2]! === "publish")) {
        const missionId = missionMatch[1]!;
        const action = missionMatch[2]!;
        const key = idempotencyKey(request);
        const expectedVersion = versionHeader(request);
        if (!key) return fail(400, "IDEMPOTENCY_KEY_REQUIRED", "Provide a valid Idempotency-Key header.", requestId);
        if (expectedVersion === null) return fail(428, "IF_MATCH_REQUIRED", "Provide the expected mission version in If-Match.", requestId);
        const raw = await readBoundedText(request, 4096);
        if (raw.trim() !== "" && raw.trim() !== "{}") return fail(400, "UNEXPECTED_BODY", "This command does not accept client-supplied pricing or state.", requestId);
        const scope = `mission.${action}:${missionId}`;
        const requestHash = await hash(raw);
        if (deps.repository.findIdempotency) {
          const prior = await deps.repository.findIdempotency({ actorId: principal.actorId, scope, key, requestHash });
          if (prior?.kind === "replay") return response(prior.responseStatus, prior.responseBody);
          if (prior?.kind === "conflict") return fail(409, "IDEMPOTENCY_KEY_REUSED", "This key was already used with a different or incomplete request.", requestId);
        }

        let precomputedDistanceMetres: number | undefined;
        if (action === "quote") {
          const snapshot = await deps.repository.unitOfWork.run((tx) => tx.loadMission(missionId));
          if (!snapshot || (snapshot.requesterId !== principal.actorId && principal.role !== "dispatcher")) {
            return fail(404, "MISSION_NOT_FOUND", "Mission was not found.", requestId);
          }
          if (principal.role !== "requester") {
            return fail(403, "FORBIDDEN", "Only the requester can request a quote.", requestId);
          }
          if (snapshot.version !== expectedVersion) {
            return fail(409, "VERSION_CONFLICT", "Mission changed; reload before retrying.", requestId);
          }
          if (snapshot.status !== "draft") {
            return fail(400, "INVALID_TRANSITION", "Only draft missions can be quoted.", requestId);
          }
          precomputedDistanceMetres = await deps.estimateDistanceMetres(snapshot.terms);
        }

        return await deps.repository.unitOfWork.run(async (tx) => {
          const claim = await tx.claimIdempotency({ actorId: principal.actorId, scope, key, requestHash });
          if (claim.kind === "replay") return response(claim.responseStatus, claim.responseBody);
          if (claim.kind === "conflict") return fail(409, "IDEMPOTENCY_KEY_REUSED", "This key was already used with a different or incomplete request.", requestId);
          const mission = await tx.loadMissionForUpdate(missionId);
          if (!mission || (mission.requesterId !== principal.actorId && principal.role !== "dispatcher")) throw new ApiFault(404, "MISSION_NOT_FOUND", "Mission was not found.");
          if (action === "quote") {
            if (principal.role !== "requester") throw new ApiFault(403, "FORBIDDEN", "Only the requester can request a quote.");
            if (precomputedDistanceMetres === undefined) throw new ApiFault(500, "QUOTE_DISTANCE_UNAVAILABLE", "Estimated route distance is unavailable.");
            const occurredAt = now();
            const quote: MissionQuote = calculateQuote({
              terms: mission.terms,
              estimatedDistanceMetres: precomputedDistanceMetres,
              policy: deps.pricingPolicy(mission.terms),
              now: occurredAt,
            });
            const result = attachQuote(mission, quote, context(principal, key, occurredAt, newId(), "system", deps.pricingServiceActorId), expectedVersion);
            if (!result.ok) throw domainFault(result);
            if (!await tx.saveMission(result.value, expectedVersion)) throw new ApiFault(409, "MISSION_VERSION_CONFLICT", "Mission changed; refresh and retry.");
            await tx.appendEvents(result.events);
            const body: ApiSuccess = { data: result.value, requestId };
            await tx.completeIdempotency({ actorId: principal.actorId, scope, key, responseStatus: 200, responseBody: body });
            return response(200, body, { etag: `"${result.value.version}"` });
          }
          if (principal.role !== "requester" || mission.requesterId !== principal.actorId) throw new ApiFault(403, "FORBIDDEN", "Only the requester can publish this mission.");
          const occurredAt = now();
          const result = publishMission(mission, context(principal, key, occurredAt, newId()), expectedVersion);
          if (!result.ok) throw domainFault(result);
          if (!await tx.saveMission(result.value, expectedVersion)) throw new ApiFault(409, "MISSION_VERSION_CONFLICT", "Mission changed; refresh and retry.");
          await tx.ensureInitialLeg({ legId: newId(), mission: result.value, occurredAt });
          await tx.appendEvents(result.events);
          const body: ApiSuccess = { data: result.value, requestId };
          await tx.completeIdempotency({ actorId: principal.actorId, scope, key, responseStatus: 200, responseBody: body });
          return response(200, body, { etag: `"${result.value.version}"` });
        });
      }
      return fail(404, "ROUTE_NOT_FOUND", "The requested API route does not exist.", requestId);
    } catch (error) {
      if (error instanceof ApiFault) return fail(error.status, error.code, error.message, requestId);
      return fail(500, "INTERNAL_ERROR", "The request could not be completed.", requestId);
    }
  };
}
