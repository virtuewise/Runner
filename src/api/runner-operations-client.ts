import type { CustodyChallenge } from "../domain/mission/custody.ts";
import type { Mission, MissionTerms } from "../domain/mission/types.ts";
import type { DispatchOffer } from "../domain/mission/dispatch.ts";
import type { Incident, IncidentCategory, IncidentSeverity, IncidentStatus } from "../domain/mission/incident-management.ts";
import type { ProviderHealthReport } from "../server/provider-runtime.ts";
import type { IncidentTimelineEntry } from "../domain/mission/incident-operations-queries.ts";
import type {
  DispatcherCandidateRecommendationSet,
  DispatcherQueueItem,
  IncidentQueueItem,
  MissionEventReplayPage,
  MissionTrackingView,
  RunnerAvailabilityView,
  RunnerAssignedWorkItem,
  RunnerOfferInboxItem,
} from "../domain/mission/network-operations-queries.ts";
import type { RunnerLocationInput } from "../domain/mission/network-operations.ts";
import type { OutboxDeadLetter, OutboxOperationalMetrics } from "../domain/mission/outbox-operations.ts";

export interface AuthenticatedApiSession {
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body: unknown, headers?: HeadersInit): Promise<T>;
  openEventStream?(path: string, signal: AbortSignal, lastEventId?: string): Promise<{
    readonly status: number;
    readonly headers: HeadersInit;
    readonly chunks: AsyncIterable<string>;
  }>;
}

export interface RunnerAvailabilityInput {
  readonly availableFrom: string;
  readonly availableUntil: string;
  readonly status: "available" | "unavailable";
}

export interface CustodyChallengeIssueInput {
  readonly missionId: string;
  readonly legId: string;
  readonly receivingLegId?: string;
  readonly purpose: "pickup" | "relay_handover" | "final_delivery";
  readonly ttlSeconds?: number;
}

export interface CustodyChallengeIssueResult {
  readonly challenge: CustodyChallenge;
  readonly token: string;
}

export interface RunnerLocationSharing {
  readonly purpose: "active_mission";
  readonly enabled: boolean;
}

function validatedId(value: string, name: string): string {
  if (!value || value.length > 128) throw new Error(`Invalid ${name}`);
  return value;
}

function resourceId(value: string, name: string): string {
  return encodeURIComponent(validatedId(value, name));
}

function locationSharingResponse(value: unknown): RunnerLocationSharing {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      (value as Record<string, unknown>).purpose !== "active_mission" ||
      typeof (value as Record<string, unknown>).enabled !== "boolean")
    throw new Error("Invalid Runner location-sharing response");
  return value as RunnerLocationSharing;
}

function locationSubmissionResponse(value: unknown): {
  readonly status: "recorded" | "stale" | "sharing_disabled";
} {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      !["recorded", "stale", "sharing_disabled"].includes(String((value as Record<string, unknown>).status)))
    throw new Error("Invalid Runner location-submission response");
  return value as { readonly status: "recorded" | "stale" | "sharing_disabled" };
}

function boundedLimit(limit: number): number {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 250)
    throw new Error("Limit must be an integer between 1 and 250");
  return limit;
}

/** Typed mobile-facing adapter for the authenticated, server-authoritative operations API. */
export function createRunnerOperationsClient(session: AuthenticatedApiSession) {
  return {
    supportsEventStreaming: typeof session.openEventStream === "function",

    async listMissions(limit = 50): Promise<readonly Mission[]> {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
        throw new Error("Mission list limit must be between 1 and 100");
      const result = await session.get<{ readonly data: readonly Mission[] }>(`/v1/missions?limit=${limit}`);
      if (!result || !Array.isArray(result.data))
        throw new Error("Invalid mission list acknowledgement");
      return result.data;
    },

    async createMission(terms: MissionTerms, key: string): Promise<Mission> {
      if (!/^[A-Za-z0-9._:-]{16,128}$/.test(key))
        throw new Error("Mission idempotency key must contain 16 to 128 safe characters");
      if (!terms || !terms.pickup || !terms.destination ||
          !Number.isFinite(terms.pickup.latitude) || !Number.isFinite(terms.pickup.longitude) ||
          !Number.isFinite(terms.destination.latitude) || !Number.isFinite(terms.destination.longitude))
        throw new Error("Mission pickup and destination must have map coordinates");
      const result = await session.post<{ readonly data: Mission }>("/v1/missions", { terms }, { "Idempotency-Key": key });
      if (!result?.data || result.data.status !== "draft" || result.data.version < 1)
        throw new Error("Invalid mission creation acknowledgement");
      return result.data;
    },

    async quoteMission(missionId: string, expectedVersion: number, key: string): Promise<Mission> {
      const id = resourceId(missionId, "mission ID");
      if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1)
        throw new Error("Invalid mission version");
      if (!/^[A-Za-z0-9._:-]{16,128}$/.test(key))
        throw new Error("Mission quote idempotency key must contain 16 to 128 safe characters");
      const result = await session.post<{ readonly data: Mission }>(
        "/v1/missions/" + id + "/quote", {}, { "Idempotency-Key": key, "If-Match": '"' + expectedVersion + '"' },
      );
      if (!result?.data || result.data.id !== missionId || result.data.status !== "quoted" ||
          result.data.version <= expectedVersion || !result.data.quote)
        throw new Error("Invalid mission quote acknowledgement");
      return result.data;
    },

    async publishMission(missionId: string, expectedVersion: number, key: string): Promise<Mission> {
      const id = resourceId(missionId, "mission ID");
      if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1)
        throw new Error("Invalid mission version");
      if (!/^[A-Za-z0-9._:-]{16,128}$/.test(key))
        throw new Error("Mission publish idempotency key must contain 16 to 128 safe characters");
      const result = await session.post<{ readonly data: Mission }>(
        "/v1/missions/" + id + "/publish", {}, { "Idempotency-Key": key, "If-Match": '"' + expectedVersion + '"' },
      );
      if (!result?.data || result.data.id !== missionId || result.data.status !== "open" ||
          result.data.version <= expectedVersion)
        throw new Error("Invalid mission publish acknowledgement");
      return result.data;
    },
    async getOffers(): Promise<readonly RunnerOfferInboxItem[]> {
      const result = await session.get<{ offers: readonly RunnerOfferInboxItem[] }>("/v1/runner/offers");
      return result.offers;
    },

    async getAssignedWork(limit = 50): Promise<readonly RunnerAssignedWorkItem[]> {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
        throw new Error("Assigned work limit must be between 1 and 100");
      const result = await session.get<{ assignments: readonly RunnerAssignedWorkItem[] }>(
        `/v1/runner/assignments?limit=${limit}`,
      );
      if (!result || !Array.isArray(result.assignments)) throw new Error("Invalid Runner assigned-work response");
      return result.assignments;
    },

    async respondToOffer(offerId: string, decision: "accept" | "decline"): Promise<void> {
      await session.post("/v1/runner/offers/respond", {
        offerId: validatedId(offerId, "offer ID"), decision,
      });
    },

    async submitLocation(location: RunnerLocationInput): Promise<{
      readonly status: "recorded" | "stale" | "sharing_disabled";
    }> {
      const capturedAt = Date.parse(location.capturedAt);
      if (!Number.isFinite(capturedAt) ||
          !Number.isFinite(location.latitude) || location.latitude < -90 || location.latitude > 90 ||
          !Number.isFinite(location.longitude) || location.longitude < -180 || location.longitude > 180 ||
          !Number.isFinite(location.accuracyMetres) || location.accuracyMetres <= 0 || location.accuracyMetres > 100 ||
          !Number.isSafeInteger(location.sequence) || location.sequence < 1 ||
          (location.headingDegrees !== undefined && (!Number.isFinite(location.headingDegrees) || location.headingDegrees < 0 || location.headingDegrees >= 360)) ||
          (location.speedMetresPerSecond !== undefined && (!Number.isFinite(location.speedMetresPerSecond) || location.speedMetresPerSecond < 0 || location.speedMetresPerSecond > 100)))
        throw new Error("Invalid Runner location snapshot");
      return locationSubmissionResponse(await session.post<unknown>("/v1/runner/location", location));
    },

    async getAvailability(): Promise<readonly RunnerAvailabilityView[]> {
      const result = await session.get<{ windows: readonly RunnerAvailabilityView[] }>("/v1/runner/availability");
      return result.windows;
    },

    async setAvailability(window: RunnerAvailabilityInput): Promise<void> {
      if (!Number.isFinite(Date.parse(window.availableFrom)) ||
          !Number.isFinite(Date.parse(window.availableUntil)) ||
          Date.parse(window.availableUntil) <= Date.parse(window.availableFrom))
        throw new Error("Availability must have a valid, increasing time window");
      const result = await session.post<unknown>("/v1/runner/availability", window);
      if (!result || typeof result !== "object" || (result as Record<string, unknown>).updated !== true)
        throw new Error("Invalid Runner availability acknowledgement");
    },

    async getLocationSharing(): Promise<RunnerLocationSharing> {
      return locationSharingResponse(await session.get<unknown>("/v1/runner/location-sharing"));
    },

    async setLocationSharing(enabled: boolean): Promise<RunnerLocationSharing> {
      const result = locationSharingResponse(await session.post<unknown>("/v1/runner/location-sharing", { enabled }));
      if (result.enabled !== enabled)
        throw new Error("Runner location-sharing acknowledgement did not match the requested state");
      return result;
    },

    async getDispatcherQueue(limit = 100): Promise<readonly DispatcherQueueItem[]> {
      const result = await session.get<{ queue: readonly DispatcherQueueItem[] }>(
        `/v1/operations/dispatch-queue?limit=${boundedLimit(limit)}`,
      );
      return result.queue;
    },

    async getGlobalTracking(limit = 100): Promise<{
      readonly asOf: string;
      readonly missions: readonly DispatcherQueueItem[];
    }> {
      const result = await session.get<{ readonly asOf: string; readonly missions: readonly DispatcherQueueItem[] }>(
        `/v1/operations/global-tracking?limit=${boundedLimit(limit)}`,
      );
      if (!result || typeof result.asOf !== "string" || !Array.isArray(result.missions))
        throw new Error("Invalid global tracking response");
      return result;
    },

    async getDispatcherCandidateRecommendations(legId: string, limit = 25): Promise<DispatcherCandidateRecommendationSet> {
      const id = resourceId(legId, "dispatch leg ID");
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50)
        throw new Error("Candidate recommendation limit must be an integer between 1 and 50");
      const result = await session.get<{ recommendations: DispatcherCandidateRecommendationSet }>(
        `/v1/operations/dispatch-legs/${id}/candidates?limit=${limit}`,
      );
      return result.recommendations;
    },

    async createDispatcherOffer(legId: string, runnerId: string, idempotencyKey: string): Promise<DispatchOffer> {
      const leg = resourceId(legId, "dispatch leg ID");
      resourceId(runnerId, "Runner ID");
      if (!/^[A-Za-z0-9._:-]{16,128}$/.test(idempotencyKey))
        throw new Error("Offer idempotency key must contain 16 to 128 safe characters");
      const result = await session.post<{ readonly offer: DispatchOffer }>(
        `/v1/operations/dispatch-legs/${leg}/offers`, { runnerId: runnerId, idempotencyKey },
      );
      if (!result || !result.offer || result.offer.legId !== legId || result.offer.runnerId !== runnerId ||
          !["offered", "accepted", "declined", "expired", "revoked"].includes(result.offer.status))
        throw new Error("Invalid dispatcher offer acknowledgement");
      return result.offer;
    },

    async reportIncident(input: {
      readonly missionId: string;
      readonly legId?: string;
      readonly category: IncidentCategory;
      readonly severity: IncidentSeverity;
      readonly title: string;
      readonly description: string;
      readonly idempotencyKey: string;
      readonly evidenceRefs?: readonly string[];
    }): Promise<{ readonly incident: Incident; readonly replayed: boolean }> {
      const validCategories = new Set<IncidentCategory>([
        "safety", "loss", "damage", "delay", "custody_dispute", "suspected_fraud", "customs", "other",
      ]);
      const validSeverities = new Set<IncidentSeverity>(["low", "medium", "high", "critical"]);
      const missionId = validatedId(input.missionId, "mission ID");
      const title = input.title.trim();
      const description = input.description.trim();
      if (!validCategories.has(input.category)) throw new Error("Invalid incident category");
      if (!validSeverities.has(input.severity)) throw new Error("Invalid incident severity");
      if (title.length < 3 || title.length > 140)
        throw new Error("Incident title must contain between 3 and 140 characters");
      if (description.length < 5 || description.length > 1000)
        throw new Error("Incident description must contain between 5 and 1000 characters");
      if (!input.idempotencyKey || !/^[A-Za-z0-9._:-]{16,128}$/.test(input.idempotencyKey))
        throw new Error("Invalid incident idempotency key");
      const evidenceRefs = (input.evidenceRefs ?? [])
        .map(item => item.trim())
        .filter(item => item.length > 0)
        .slice(0, 10);
      return await session.post<{ readonly incident: Incident; readonly replayed: boolean }>("/v1/incidents", {
        missionId,
        ...(input.legId ? { legId: validatedId(input.legId, "leg ID") } : {}),
        category: input.category,
        severity: input.severity,
        title,
        description,
        idempotencyKey: input.idempotencyKey,
        ...(evidenceRefs.length ? { evidenceRefs } : {}),
      });
    },

    async getProviderHealth(): Promise<ProviderHealthReport> {
      const report = await session.get<ProviderHealthReport>("/v1/operations/provider-health");
      if (!report || !["ready", "degraded", "unavailable"].includes(report.status) || !Array.isArray(report.providers))
        throw new Error("Invalid provider health acknowledgement");
      return report;
    },

    async getIncidentQueue(limit = 100): Promise<readonly IncidentQueueItem[]> {
      const result = await session.get<{ incidents: readonly IncidentQueueItem[] }>(
        `/v1/operations/incidents?limit=${boundedLimit(limit)}`,
      );
      return result.incidents;
    },

    async getIncidentTimeline(incidentId: string): Promise<readonly IncidentTimelineEntry[]> {
      const id = resourceId(incidentId, "incident ID");
      const result = await session.get<{ readonly events: readonly IncidentTimelineEntry[] }>(`/v1/incidents/${id}/timeline`);
      return result.events;
    },

    async placeMissionSafetyHold(missionId: string, input: { readonly reason: string; readonly idempotencyKey: string }): Promise<{ readonly placed: boolean; readonly replayed: boolean }> {
      const id = resourceId(missionId, "mission ID");
      const reason = input.reason.trim();
      if (reason.length < 3 || reason.length > 500)
        throw new Error("Safety hold reason must contain between 3 and 500 characters");
      if (!input.idempotencyKey || input.idempotencyKey.length > 128 ||
          !/^[A-Za-z0-9._:-]{16,128}$/.test(input.idempotencyKey))
        throw new Error("Invalid safety hold idempotency key");
      return await session.post<{ readonly placed: boolean; readonly replayed: boolean }>(
        `/v1/missions/${id}/safety-hold`, { reason, idempotencyKey: input.idempotencyKey },
      );
    },

    async releaseMissionSafetyHold(missionId: string, input: {
      readonly expectedVersion: number;
      readonly justification: string;
      readonly idempotencyKey: string;
    }): Promise<{ readonly released: boolean; readonly replayed: boolean }> {
      const id = resourceId(missionId, "mission ID");
      const justification = input.justification.trim();
      if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1)
        throw new Error("Invalid mission version");
      if (justification.length < 10 || justification.length > 1000)
        throw new Error("Release justification must contain between 10 and 1000 characters");
      if (!input.idempotencyKey || !/^[A-Za-z0-9._:-]{16,128}$/.test(input.idempotencyKey))
        throw new Error("Invalid safety hold release idempotency key");
      return await session.post<{ readonly released: boolean; readonly replayed: boolean }>(
        `/v1/missions/${id}/safety-hold/release`,
        { expectedVersion:input.expectedVersion,justification,idempotencyKey:input.idempotencyKey },
      );
    },

    async transitionIncident(incidentId: string, input: {
      readonly expectedVersion: number;
      readonly nextStatus: IncidentStatus;
      readonly idempotencyKey: string;
      readonly resolutionCode?: string;
      readonly resolutionNote?: string;
    }): Promise<{ readonly incident: IncidentQueueItem; readonly replayed: boolean }> {
      const id = resourceId(incidentId, "incident ID");
      if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1)
        throw new Error("Invalid incident version");
      if (!input.idempotencyKey || input.idempotencyKey.length > 128 ||
          !/^[A-Za-z0-9._:-]{16,128}$/.test(input.idempotencyKey))
        throw new Error("Invalid incident idempotency key");
      const transitions: Readonly<Record<string, readonly IncidentStatus[]>> = {
        open: ["triaged", "investigating", "dismissed"],
        triaged: ["investigating", "resolved", "dismissed"],
        investigating: ["resolved", "dismissed"],
        resolved: [],
        dismissed: [],
      };
      if (!Object.values(transitions).some(statuses => statuses.includes(input.nextStatus)))
        throw new Error("Invalid incident status");
      const terminal = input.nextStatus === "resolved" || input.nextStatus === "dismissed";
      const resolutionCode = input.resolutionCode?.trim();
      const resolutionNote = input.resolutionNote?.trim();
      if (terminal && (!resolutionCode || resolutionCode.length < 2 || resolutionCode.length > 80 ||
          !resolutionNote || resolutionNote.length < 3 || resolutionNote.length > 1000))
        throw new Error("Resolution code and note are required");
      return await session.post<{ readonly incident: IncidentQueueItem; readonly replayed: boolean }>(
        `/v1/incidents/${id}/transition`,
        {
          expectedVersion: input.expectedVersion,
          nextStatus: input.nextStatus,
          idempotencyKey: input.idempotencyKey,
          ...(terminal ? { resolutionCode, resolutionNote } : {}),
        },
      );
    },

    async getOutboxOperations(limit = 50): Promise<{
      readonly deadLetters: readonly OutboxDeadLetter[];
      readonly metrics: OutboxOperationalMetrics;
    }> {
      const result = await session.get<{
        readonly deadLetters: readonly OutboxDeadLetter[];
        readonly metrics: OutboxOperationalMetrics;
      }>(`/v1/operations/outbox/dead-letters?limit=${boundedLimit(limit)}`);
      return result;
    },

    async replayOutboxDeadLetter(messageId: string, input: {
      readonly reason: string;
      readonly idempotencyKey: string;
    }): Promise<{ readonly replayed: boolean; readonly alreadyReplayed: boolean }> {
      const id = resourceId(messageId, "outbox message ID");
      const reason = input.reason.trim();
      if (reason.length < 3 || reason.length > 500)
        throw new Error("Replay reason must contain between 3 and 500 characters");
      if (!input.idempotencyKey || input.idempotencyKey.length > 128)
        throw new Error("Invalid replay idempotency key");
      return await session.post<{ readonly replayed: boolean; readonly alreadyReplayed: boolean }>(
        `/v1/operations/outbox/dead-letters/${id}/replay`,
        { reason, idempotencyKey: input.idempotencyKey },
      );
    },

    async getMissionTracking(missionId: string): Promise<MissionTrackingView> {
      const result = await session.get<{ mission: MissionTrackingView }>(
        `/v1/missions/${resourceId(missionId, "mission ID")}/tracking`,
      );
      return result.mission;
    },

    async getMissionEvents(missionId: string, afterSequence = 0, limit = 100): Promise<MissionEventReplayPage> {
      const id = resourceId(missionId, "mission ID");
      if (!Number.isSafeInteger(afterSequence) || afterSequence < 0)
        throw new Error("Mission event cursor must be a non-negative safe integer");
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
        throw new Error("Mission event page size must be between 1 and 100");
      return await session.get<MissionEventReplayPage>(
        `/v1/missions/${id}/events?after=${afterSequence}&limit=${limit}`,
      );
    },

    async openMissionEventStream(missionId: string, signal: AbortSignal, afterSequence = 0) {
      const id = resourceId(missionId, "mission ID");
      if (!Number.isSafeInteger(afterSequence) || afterSequence < 0)
        throw new Error("Mission event cursor must be a non-negative safe integer");
      if (!session.openEventStream)
        throw new Error("Authenticated session does not support event streaming");
      return await session.openEventStream(
        `/v1/missions/${id}/events/stream?after=${afterSequence}`,
        signal,
        String(afterSequence),
      );
    },
    async issueCustodyChallenge(input: CustodyChallengeIssueInput): Promise<CustodyChallengeIssueResult> {
      if (input.receivingLegId && input.receivingLegId === input.legId)
        throw new Error("Receiving leg must differ from releasing leg");
      if (input.purpose === "relay_handover" && !input.receivingLegId)
        throw new Error("Relay handover requires a receiving leg");
      if (input.purpose !== "relay_handover" && input.receivingLegId)
        throw new Error("Receiving leg is only valid for relay handovers");
      if (input.ttlSeconds !== undefined &&
          (!Number.isSafeInteger(input.ttlSeconds) || input.ttlSeconds < 30 || input.ttlSeconds > 900))
        throw new Error("Custody challenge TTL must be between 30 and 900 seconds");
      return await session.post<CustodyChallengeIssueResult>("/v1/custody/challenges", {
        ...input,
        missionId: validatedId(input.missionId, "mission ID"),
        legId: validatedId(input.legId, "leg ID"),
        ...(input.receivingLegId ? { receivingLegId: validatedId(input.receivingLegId, "receiving leg ID") } : {}),
      });
    },

    async confirmCustodyChallenge(challengeId: string, token: string): Promise<{ challenge: CustodyChallenge }> {
      const id = resourceId(challengeId, "challenge ID");
      if (!token || token.length > 512) throw new Error("Invalid custody token");
      return await session.post<{ challenge: CustodyChallenge }>(
        `/v1/custody/challenges/${id}/confirm`, { token },
      );
    },

    /** Registers this device for server-sent alerts. The server derives the owner from the verified token. */
    async registerPushDevice(input: {
      readonly deviceId: string; readonly token: string; readonly platform: "android" | "ios";
    }): Promise<PushDeviceView> {
      if (!/^[A-Za-z0-9._:-]{8,128}$/.test(input.deviceId)) throw new Error("Invalid push device ID");
      if (!/^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{8,128}\]$/.test(input.token))
        throw new Error("Invalid Expo push token");
      if (input.platform !== "android" && input.platform !== "ios") throw new Error("Invalid push platform");
      const result = await session.post<{ device: PushDeviceView }>("/v1/push/devices", {
        deviceId: input.deviceId, token: input.token, platform: input.platform,
      });
      if (!result?.device || result.device.deviceId !== input.deviceId)
        throw new Error("Invalid push device acknowledgement");
      return result.device;
    },

    async revokePushDevice(deviceId: string): Promise<void> {
      if (!/^[A-Za-z0-9._:-]{8,128}$/.test(deviceId)) throw new Error("Invalid push device ID");
      await session.post("/v1/push/devices/revoke", { deviceId });
    },

    async listPushDevices(): Promise<readonly PushDeviceView[]> {
      const result = await session.get<{ devices: readonly PushDeviceView[] }>("/v1/push/devices");
      if (!result || !Array.isArray(result.devices)) throw new Error("Invalid push device response");
      return result.devices;
    },

  };
}
import type { PushDeviceView } from "../domain/mission/push-notifications.ts";
