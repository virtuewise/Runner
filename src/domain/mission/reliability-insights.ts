export type ReliabilityEventType =
  | "dispatch.offer_created"
  | "dispatch.offer_accepted"
  | "dispatch.offer_declined"
  | "dispatch.offer_expired"
  | "mission.delivered"
  | "mission.failed"
  | "custody.handover_confirmed";

export interface RunnerReliabilityEvent {
  readonly runnerId: string;
  readonly eventType: ReliabilityEventType;
  readonly occurredAt: string;
}

export interface RunnerReliabilitySummary {
  readonly runnerId: string;
  readonly offersReceived: number;
  readonly offersAccepted: number;
  readonly offersDeclined: number;
  readonly offersExpired: number;
  readonly offersAwaitingOutcome: number;
  readonly resolvedOffers: number;
  readonly acceptanceRate: number | null;
  readonly completedMissions: number;
  readonly failedMissions: number;
  readonly confirmedHandovers: number;
  readonly evidenceLevel: "insufficient" | "early" | "established";
  readonly windowStart: string;
  readonly windowEnd: string;
}

const eventTypes = new Set<ReliabilityEventType>([
  "dispatch.offer_created", "dispatch.offer_accepted", "dispatch.offer_declined",
  "dispatch.offer_expired", "mission.delivered", "mission.failed", "custody.handover_confirmed",
]);

/**
 * Produces descriptive operational measures, never a composite reputation score.
 * Missing outcomes remain visible as awaiting outcome and are excluded from acceptance rate.
 */
export function summarizeRunnerReliability(input: {
  readonly events: readonly RunnerReliabilityEvent[];
  readonly windowStart: string;
  readonly windowEnd: string;
}): readonly RunnerReliabilitySummary[] {
  const start = Date.parse(input.windowStart), end = Date.parse(input.windowEnd);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end)
    throw new Error("Invalid reliability reporting window");

  const summaries = new Map<string, {
    received: number; accepted: number; declined: number; expired: number;
    delivered: number; failed: number; handovers: number;
  }>();

  for (const event of input.events) {
    const occurredAt = Date.parse(event.occurredAt);
    if (!event.runnerId || !Number.isFinite(occurredAt) || occurredAt < start || occurredAt >= end ||
        !eventTypes.has(event.eventType)) continue;
    const row = summaries.get(event.runnerId) ?? {
      received: 0, accepted: 0, declined: 0, expired: 0, delivered: 0, failed: 0, handovers: 0,
    };
    switch (event.eventType) {
      case "dispatch.offer_created": row.received += 1; break;
      case "dispatch.offer_accepted": row.accepted += 1; break;
      case "dispatch.offer_declined": row.declined += 1; break;
      case "dispatch.offer_expired": row.expired += 1; break;
      case "mission.delivered": row.delivered += 1; break;
      case "mission.failed": row.failed += 1; break;
      case "custody.handover_confirmed": row.handovers += 1; break;
    }
    summaries.set(event.runnerId, row);
  }

  return [...summaries.entries()].map(([runnerId, row]) => {
    const resolved = row.accepted + row.declined + row.expired;
    const awaiting = Math.max(0, row.received - resolved);
    return {
      runnerId, offersReceived: row.received, offersAccepted: row.accepted,
      offersDeclined: row.declined, offersExpired: row.expired,
      offersAwaitingOutcome: awaiting, resolvedOffers: resolved,
      acceptanceRate: resolved === 0 ? null : row.accepted / resolved,
      completedMissions: row.delivered, failedMissions: row.failed,
      confirmedHandovers: row.handovers,
      evidenceLevel: (resolved < 10 ? "insufficient" : resolved < 30 ? "early" : "established") as RunnerReliabilitySummary["evidenceLevel"],
      windowStart: input.windowStart, windowEnd: input.windowEnd,
    };
  }).sort((left, right) => left.runnerId.localeCompare(right.runnerId));
}
