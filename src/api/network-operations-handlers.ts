import { acceptDispatchOffer, declineDispatchOffer } from "../domain/mission/dispatch-lifecycle.ts";
import { createDispatchOfferForLeg } from "../domain/mission/dispatch.ts";
import { ingestRunnerLocation, setRunnerLocationSharing, updateRunnerAvailability } from "../domain/mission/network-operations.ts";
import type { NetworkOperationsRepository, RunnerAvailabilityInput, RunnerLocationInput } from "../domain/mission/network-operations.ts";
import { placeMissionSafetyHold, releaseMissionSafetyHold, reportMissionIncident, transitionMissionIncident } from "../domain/mission/incident-management.ts";
import type { IncidentRepository, IncidentCategory, IncidentSeverity, IncidentStatus } from "../domain/mission/incident-management.ts";
import type { ExecutionRepository } from "../domain/mission/execution-persistence.ts";
import type { OperationsPrincipal, PostgresNetworkOperationsQueries } from "../domain/mission/network-operations-queries.ts";
import type { IncidentTimelineEntry } from "../domain/mission/incident-operations-queries.ts";
import { createMissionEventStream } from "./mission-event-stream.ts";

export interface NetworkOperationsHandlerDependencies {
  readonly authenticate: (request: Request) => Promise<OperationsPrincipal | null>;
  readonly executionRepository: ExecutionRepository;
  readonly availabilityRepository: NetworkOperationsRepository;
  readonly incidentRepository: IncidentRepository;
  readonly incidentTimeline: (input: { readonly principal: OperationsPrincipal; readonly incidentId: string }) => Promise<readonly IncidentTimelineEntry[] | null>;
  readonly queries: Pick<PostgresNetworkOperationsQueries,
    "getRunnerAvailability" | "getRunnerOfferInbox" | "getRunnerAssignedWork" | "getMissionTracking" | "getMissionEvents" | "getDispatcherQueue" | "getDispatcherCandidateRecommendations" | "getIncidentQueue">;
  readonly now: () => string;
}
const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const forbidden = () => json({ error: "FORBIDDEN" }, 403);
const unauthenticated = () => json({ error: "UNAUTHENTICATED" }, 401);
const methodNotAllowed = () => json({ error: "METHOD_NOT_ALLOWED" }, 405);
const invalidRequest = () => json({ error: "INVALID_REQUEST" }, 400);

export function createNetworkOperationsHandlers(deps: NetworkOperationsHandlerDependencies) {
  return {
    async incidentQueue(request: Request): Promise<Response> {
      if (request.method !== "GET") return methodNotAllowed();
      const principal = await deps.authenticate(request);
      if (!principal) return unauthenticated();
      if (principal.role !== "trust_operator") return forbidden();
      const url = new URL(request.url);
      const rawLimit = url.searchParams.get("limit");
      const limit = rawLimit === null ? 100 : Number(rawLimit);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 250) return invalidRequest();
      const incidents = await deps.queries.getIncidentQueue({principal,now:deps.now(),limit});
      return json({incidents});
    },

    async incidentTimeline(request: Request, pathIncidentId?: string): Promise<Response> {
      if (request.method !== "GET") return methodNotAllowed();
      const principal = await deps.authenticate(request);
      if (!principal) return unauthenticated();
      const incidentId = pathIncidentId ?? new URL(request.url).searchParams.get("incidentId");
      if (typeof incidentId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(incidentId)) return invalidRequest();
      try {
        const timeline = await deps.incidentTimeline({ principal, incidentId });
        return timeline === null ? json({ error: "NOT_FOUND" }, 404) : json({ events: timeline });
      } catch (error) {
        if (error instanceof Error && error.message === "Forbidden") return forbidden();
        throw error;
      }
    },

    async reportIncident(request: Request): Promise<Response> {
      if (request.method !== "POST") return methodNotAllowed();
      const principal = await deps.authenticate(request);
      if (!principal) return unauthenticated();
      let body: unknown;
      try { body = await request.json(); } catch { return invalidRequest(); }
      if (!body || typeof body !== "object" || Array.isArray(body)) return invalidRequest();
      const input = body as Record<string, unknown>;
      if (typeof input.missionId !== "string" || typeof input.idempotencyKey !== "string" ||
          typeof input.category !== "string" || typeof input.severity !== "string" ||
          typeof input.title !== "string" || typeof input.description !== "string" ||
          (input.legId !== undefined && typeof input.legId !== "string") ||
          (input.evidenceRefs !== undefined && (!Array.isArray(input.evidenceRefs) || !input.evidenceRefs.every(x=>typeof x==="string"))))
        return invalidRequest();
      const result = await reportMissionIncident({
        repository:deps.incidentRepository,id:crypto.randomUUID(),missionId:input.missionId,
        ...(typeof input.legId==="string"?{legId:input.legId}:{}),
        actor:principal,idempotencyKey:input.idempotencyKey,category:input.category as IncidentCategory,
        severity:input.severity as IncidentSeverity,title:input.title,description:input.description,
        evidenceRefs:(input.evidenceRefs as string[]|undefined)??[],now:deps.now(),
      });
      return result.ok ? json({incident:result.incident,replayed:result.replayed===true}) :
        json({error:result.reason},result.reason==="FORBIDDEN"?403:404);
    },

    async transitionIncident(request: Request, pathIncidentId?: string): Promise<Response> {
      if (request.method !== "POST") return methodNotAllowed();
      const principal = await deps.authenticate(request);
      if (!principal) return unauthenticated();
      if (principal.role !== "trust_operator") return forbidden();
      let body: unknown;
      try { body = await request.json(); } catch { return invalidRequest(); }
      if (!body || typeof body !== "object" || Array.isArray(body)) return invalidRequest();
      const input = body as Record<string, unknown>;
      const incidentId = pathIncidentId ?? input.incidentId;
      if (typeof incidentId !== "string" || (pathIncidentId && input.incidentId !== undefined && input.incidentId !== pathIncidentId) ||
          typeof input.expectedVersion!=="number" || typeof input.nextStatus!=="string" ||
          typeof input.idempotencyKey!=="string") return invalidRequest();
      const result = await transitionMissionIncident({
        repository:deps.incidentRepository,incidentId,actor:principal,
        expectedVersion:input.expectedVersion,nextStatus:input.nextStatus as IncidentStatus,
        idempotencyKey:input.idempotencyKey,
        ...(typeof input.assignedOperatorId==="string"?{assignedOperatorId:input.assignedOperatorId}:{}),
        ...(typeof input.resolutionCode==="string"?{resolutionCode:input.resolutionCode}:{}),
        ...(typeof input.resolutionNote==="string"?{resolutionNote:input.resolutionNote}:{}),now:deps.now(),
      });
      return result.ok ? json({incident:result.incident,replayed:result.replayed===true}) :
        json({error:result.reason},result.reason==="NOT_FOUND"?404:result.reason==="FORBIDDEN"?403:409);
    },

    async placeSafetyHold(request: Request, pathMissionId?: string): Promise<Response> {
      if (request.method !== "POST") return methodNotAllowed();
      const principal = await deps.authenticate(request);
      if (!principal) return unauthenticated();
      if (principal.role !== "trust_operator") return forbidden();
      let body: unknown;
      try { body = await request.json(); } catch { return invalidRequest(); }
      if (!body || typeof body !== "object" || Array.isArray(body)) return invalidRequest();
      const input = body as Record<string, unknown>;
      const missionId = pathMissionId ?? input.missionId;
      if (typeof missionId!=="string" || (pathMissionId && input.missionId !== undefined && input.missionId !== pathMissionId) ||
          typeof input.reason!=="string" || input.reason.trim().length<3 || input.reason.length>500 ||
          typeof input.idempotencyKey!=="string" || !/^[A-Za-z0-9._:-]{16,128}$/.test(input.idempotencyKey)) return invalidRequest();
      const result = await placeMissionSafetyHold({
        repository:deps.incidentRepository,missionId,actor:principal,
        reason:input.reason,idempotencyKey:input.idempotencyKey,now:deps.now(),
      });
      return result.ok ? json({placed:true,replayed:result.replayed===true}) :
        json({error:result.reason},result.reason==="FORBIDDEN"?403:result.reason==="NOT_FOUND"?404:409);
    },

    async releaseSafetyHold(request: Request, pathMissionId?: string): Promise<Response> {
      if (request.method !== "POST") return methodNotAllowed();
      const principal = await deps.authenticate(request);
      if (!principal) return unauthenticated();
      if (principal.role !== "trust_operator") return forbidden();
      let body: unknown;
      try { body = await request.json(); } catch { return invalidRequest(); }
      if (!body || typeof body !== "object" || Array.isArray(body)) return invalidRequest();
      const input = body as Record<string, unknown>;
      const missionId = pathMissionId ?? input.missionId;
      if (typeof missionId !== "string" || (pathMissionId && input.missionId !== undefined && input.missionId !== pathMissionId) ||
          typeof input.expectedVersion !== "number" || !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1 ||
          typeof input.justification !== "string" || input.justification.trim().length < 10 || input.justification.length > 1000 ||
          typeof input.idempotencyKey !== "string" || !/^[A-Za-z0-9._:-]{16,128}$/.test(input.idempotencyKey))
        return invalidRequest();
      const result = await releaseMissionSafetyHold({
        repository:deps.incidentRepository,missionId,actor:principal,expectedVersion:input.expectedVersion,
        justification:input.justification,idempotencyKey:input.idempotencyKey,now:deps.now(),
      });
      if (result.ok) return json({released:true,replayed:result.replayed===true});
      const status = result.reason === "FORBIDDEN" ? 403 : result.reason === "NOT_FOUND" ? 404 :
        result.reason === "NOT_HELD" ? 409 : 409;
      return json({error:result.reason},status);
    },

    async runnerLocationSharing(request: Request): Promise<Response> {
      const principal = await deps.authenticate(request);
      if (!principal) return unauthenticated();
      if (principal.role !== "runner") return forbidden();
      if (request.method === "GET") {
        const enabled = await deps.availabilityRepository.getLocationSharing(principal.actorId);
        return json({purpose:"active_mission",enabled});
      }
      if (request.method !== "POST") return methodNotAllowed();
      let body: unknown;
      try { body = await request.json(); } catch { return invalidRequest(); }
      if (!body || typeof body !== "object" || Array.isArray(body) ||
          typeof (body as Record<string,unknown>).enabled !== "boolean") return invalidRequest();
      const enabled = (body as Record<string,unknown>).enabled as boolean;
      await setRunnerLocationSharing({
        repository:deps.availabilityRepository,authenticatedRunnerId:principal.actorId,enabled,now:deps.now(),
      });
      return json({purpose:"active_mission",enabled});
    },

    async runnerLocation(request: Request): Promise<Response> {
      if (request.method !== "POST") return methodNotAllowed();
      const principal = await deps.authenticate(request);
      if (!principal) return unauthenticated();
      if (principal.role !== "runner") return forbidden();
      let body: unknown;
      try { body = await request.json(); } catch { return invalidRequest(); }
      if (!body || typeof body !== "object" || Array.isArray(body)) return invalidRequest();
      const input = body as Record<string, unknown>;
      if (typeof input.latitude !== "number" || typeof input.longitude !== "number" ||
          typeof input.accuracyMetres !== "number" || typeof input.capturedAt !== "string" ||
          typeof input.sequence !== "number" || !Number.isSafeInteger(input.sequence) ||
          (input.headingDegrees !== undefined && typeof input.headingDegrees !== "number") ||
          (input.speedMetresPerSecond !== undefined && typeof input.speedMetresPerSecond !== "number"))
        return invalidRequest();
      const location: RunnerLocationInput = {
        latitude: input.latitude,
        longitude: input.longitude,
        accuracyMetres: input.accuracyMetres,
        capturedAt: input.capturedAt,
        sequence: input.sequence,
        ...(typeof input.headingDegrees === "number" ? { headingDegrees: input.headingDegrees } : {}),
        ...(typeof input.speedMetresPerSecond === "number" ? { speedMetresPerSecond: input.speedMetresPerSecond } : {}),
      };
      const result = await ingestRunnerLocation({
        repository: deps.availabilityRepository,
        authenticatedRunnerId: principal.actorId,
        location,
        now: deps.now(),
      });
      if (!result.ok) return json({ error: result.reason }, 422);
      return json({ status: result.value.status }, result.value.status === "recorded" ? 200 : 409);
    },

    async runnerAvailability(request: Request): Promise<Response> {
      const principal = await deps.authenticate(request);
      if (!principal) return unauthenticated();
      if (principal.role !== "runner") return forbidden();
      if (request.method === "GET") {
        const windows = await deps.queries.getRunnerAvailability({
          authenticatedRunnerId: principal.actorId, now: deps.now(),
        });
        return json({ windows });
      }
      if (request.method !== "POST") return methodNotAllowed();
      let body: unknown;
      try { body = await request.json(); } catch { return invalidRequest(); }
      if (!body || typeof body !== "object" || Array.isArray(body)) return invalidRequest();
      const input = body as Record<string, unknown>;
      if (typeof input.availableFrom !== "string" || typeof input.availableUntil !== "string" ||
          (input.status !== "available" && input.status !== "unavailable")) return invalidRequest();
      const result = await updateRunnerAvailability({
        repository: deps.availabilityRepository,
        authenticatedRunnerId: principal.actorId,
        window: input as unknown as RunnerAvailabilityInput,
        now: deps.now(),
      });
      return result.ok ? json({ updated: true }) : invalidRequest();
    },

    async runnerOffers(request: Request): Promise<Response> {
      if (request.method !== "GET") return methodNotAllowed();
      const principal = await deps.authenticate(request);
      if (!principal) return unauthenticated();
      if (principal.role !== "runner") return forbidden();
      const offers = await deps.queries.getRunnerOfferInbox({
        authenticatedRunnerId: principal.actorId, now: deps.now(),
      });
      return json({ offers });
    },

    async runnerAssignments(request: Request): Promise<Response> {
      if (request.method !== "GET") return methodNotAllowed();
      const principal = await deps.authenticate(request);
      if (!principal) return unauthenticated();
      if (principal.role !== "runner") return forbidden();
      const url = new URL(request.url);
      const rawLimit = url.searchParams.get("limit");
      const limit = rawLimit === null ? 50 : Number(rawLimit);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) return invalidRequest();
      const assignments = await deps.queries.getRunnerAssignedWork({
        authenticatedRunnerId: principal.actorId, now: deps.now(), limit,
      });
      return json({ assignments });
    },

    async respondToOffer(request: Request): Promise<Response> {
      if (request.method !== "POST") return methodNotAllowed();
      const principal = await deps.authenticate(request);
      if (!principal) return unauthenticated();
      if (principal.role !== "runner") return forbidden();
      let body: unknown;
      try { body = await request.json(); } catch { return invalidRequest(); }
      if (!body || typeof body !== "object" || Array.isArray(body)) return invalidRequest();
      const input = body as Record<string, unknown>;
      if (typeof input.offerId !== "string" || input.offerId.length < 1 || input.offerId.length > 128 ||
          (input.decision !== "accept" && input.decision !== "decline")) return invalidRequest();
      const command = {
        repository: deps.executionRepository, offerId: input.offerId,
        authenticatedRunnerId: principal.actorId, now: deps.now(),
      };
      const result = input.decision === "accept"
        ? await acceptDispatchOffer(command)
        : await declineDispatchOffer(command);
      if (!result.ok) {
        const status = result.reason === "NOT_FOUND" ? 404 :
          result.reason === "FORBIDDEN" ? 403 :
          result.reason === "EXPIRED" ? 410 :
          result.reason === "CONFLICT" ? 409 : 422;
        return json({ error: result.reason }, status);
      }
      return json({ offer: result.offer, replayed: result.replayed === true });
    },

    async missionTracking(request: Request, missionId: string): Promise<Response> {
      if (request.method !== "GET") return methodNotAllowed();
      const principal = await deps.authenticate(request);
      if (!principal) return unauthenticated();
      const tracking = await deps.queries.getMissionTracking({
        principal, missionId, now: deps.now(),
      });
      return tracking ? json({ mission: tracking }) : json({ error: "NOT_FOUND" }, 404);
    },

    async missionEvents(request: Request, missionId: string): Promise<Response> {
      if (request.method !== "GET") return methodNotAllowed();
      const principal = await deps.authenticate(request);
      if (!principal) return unauthenticated();
      const url = new URL(request.url);
      const rawAfter = url.searchParams.get("after");
      const rawLimit = url.searchParams.get("limit");
      const afterSequence = rawAfter === null ? 0 : Number(rawAfter);
      const limit = rawLimit === null ? 100 : Number(rawLimit);
      if ((rawAfter !== null && !/^(0|[1-9][0-9]*)$/.test(rawAfter)) ||
          (rawLimit !== null && !/^(0|[1-9][0-9]*)$/.test(rawLimit)) ||
          !Number.isSafeInteger(afterSequence) || afterSequence < 0 ||
          !Number.isSafeInteger(limit) || limit < 1 || limit > 100) return invalidRequest();
      const page = await deps.queries.getMissionEvents({
        principal, missionId, afterSequence, limit,
      });
      return page ? json(page) : json({ error: "NOT_FOUND" }, 404);
    },

    async missionEventStream(request: Request, missionId: string): Promise<Response> {
      if (request.method !== "GET") return methodNotAllowed();
      const principal = await deps.authenticate(request);
      if (!principal) return unauthenticated();
      const url = new URL(request.url);
      const rawAfter = url.searchParams.get("after");
      const lastEventId = request.headers.get("last-event-id");
      const cursor = lastEventId ?? rawAfter ?? "0";
      if (!/^(0|[1-9][0-9]*)$/.test(cursor)) return invalidRequest();
      const afterSequence = Number(cursor);
      if (!Number.isSafeInteger(afterSequence)) return invalidRequest();
      return createMissionEventStream({
        afterSequence,
        signal: request.signal,
        readPage: (after, limit) => deps.queries.getMissionEvents({
          principal, missionId, afterSequence: after, limit,
        }),
      });
    },

    async createDispatcherOffer(request: Request, legId?: string): Promise<Response> {
      if (request.method !== "POST") return methodNotAllowed();
      const principal = await deps.authenticate(request);
      if (!principal) return unauthenticated();
      if (principal.role !== "dispatcher" && principal.role !== "trust_operator") return forbidden();
      if (!legId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(legId))
        return invalidRequest();
      let body: unknown;
      try { body = await request.json(); } catch { return invalidRequest(); }
      if (!body || typeof body !== "object" || Array.isArray(body)) return invalidRequest();
      const input = body as Record<string, unknown>;
      if (Object.keys(input).some((key) => key !== "runnerId" && key !== "idempotencyKey")) return invalidRequest();
      if (typeof input.runnerId !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.runnerId) ||
          typeof input.idempotencyKey !== "string" ||
          !/^[A-Za-z0-9._:-]{16,128}$/.test(input.idempotencyKey))
        return invalidRequest();
      const result = await createDispatchOfferForLeg({
        repository: deps.executionRepository, legId, runnerId: input.runnerId,
        dispatcherId: principal.actorId, dispatcherRole: principal.role, idempotencyKey: input.idempotencyKey, now: deps.now(),
        offerId: crypto.randomUUID(), eventId: crypto.randomUUID(),
        policy: { offerTtlSeconds: 300, maxCandidates: 100 },
      });
      if (!result.ok) return json({ error: result.reason }, 409);
      return json({ offer: result.offer }, 201);
    },

    async dispatcherCandidateRecommendations(request: Request, legId?: string): Promise<Response> {
      if (request.method !== "GET") return methodNotAllowed();
      const principal = await deps.authenticate(request);
      if (!principal) return unauthenticated();
      if (principal.role !== "dispatcher" && principal.role !== "trust_operator") return forbidden();
      if (!legId || legId.length > 128) return invalidRequest();
      const url = new URL(request.url);
      const rawLimit = url.searchParams.get("limit");
      const limit = rawLimit === null ? 25 : Number(rawLimit);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) return invalidRequest();
      const recommendations = await deps.queries.getDispatcherCandidateRecommendations({
        principal, legId, now: deps.now(), limit,
      });
      return recommendations ? json({ recommendations }) : json({ error: "NOT_FOUND" }, 404);
    },

    async dispatcherQueue(request: Request): Promise<Response> {
      if (request.method !== "GET") return methodNotAllowed();
      const principal = await deps.authenticate(request);
      if (!principal) return unauthenticated();
      if (principal.role !== "dispatcher" && principal.role !== "trust_operator") return forbidden();
      const url = new URL(request.url);
      const rawLimit = url.searchParams.get("limit");
      const limit = rawLimit === null ? 100 : Number(rawLimit);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 250) return invalidRequest();
      const queue = await deps.queries.getDispatcherQueue({ principal, now: deps.now(), limit });
      return json({ queue });
    },

    async globalTracking(request: Request): Promise<Response> {
      if (request.method !== "GET") return methodNotAllowed();
      const principal = await deps.authenticate(request);
      if (!principal) return unauthenticated();
      if (principal.role !== "dispatcher" && principal.role !== "trust_operator") return forbidden();
      const rawLimit = new URL(request.url).searchParams.get("limit");
      const limit = rawLimit === null ? 100 : Number(rawLimit);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 250) return invalidRequest();
      const asOf = deps.now();
      const queue = await deps.queries.getDispatcherQueue({ principal, now: asOf, limit });
      return json({ asOf, missions: queue });
    },
  };
}
