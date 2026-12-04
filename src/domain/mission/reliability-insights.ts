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
  readonly offerId?: string;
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
 * Offer outcomes are matched to offers created inside the same reporting window.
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
    offers: Map<string, "accepted" | "declined" | "expired" | null>;
    delivered: number; failed: number; handovers: number;
  }>();

  const orderedEvents = [...input.events].sort((left, right) =>
    Date.parse(left.occurredAt) - Date.parse(right.occurredAt));
  for (const event of orderedEvents) {
    const occurredAt = Date.parse(event.occurredAt);
    if (!event.runnerId || !Number.isFinite(occurredAt) || occurredAt < start || occurredAt >= end ||
        !eventTypes.has(event.eventType)) continue;
    const row = summaries.get(event.runnerId) ?? {
      offers: new Map<string, "accepted" | "declined" | "expired" | null>(),
      delivered: 0, failed: 0, handovers: 0,
    };
    switch (event.eventType) {
      case "dispatch.offer_created":
        if (event.offerId && !row.offers.has(event.offerId)) row.offers.set(event.offerId, null);
        break;
      case "dispatch.offer_accepted":
      case "dispatch.offer_declined":
      case "dispatch.offer_expired": {
        if (!event.offerId || !row.offers.has(event.offerId)) break;
        const current = row.offers.get(event.offerId);
        if (current === null) row.offers.set(event.offerId, event.eventType.slice("dispatch.offer_".length) as
          "accepted" | "declined" | "expired");
        break;
      }
      case "mission.delivered": row.delivered += 1; break;
      case "mission.failed": row.failed += 1; break;
      case "custody.handover_confirmed": row.handovers += 1; break;
    }
    summaries.set(event.runnerId, row);
  }

  return [...summaries.entries()].map(([runnerId, row]) => {
    const offersReceived = row.offers.size;
    const outcomes = [...row.offers.values()];
    const accepted = outcomes.filter(outcome => outcome === "accepted").length;
    const declined = outcomes.filter(outcome => outcome === "declined").length;
    const expired = outcomes.filter(outcome => outcome === "expired").length;
    const resolved = accepted + declined + expired;
    return {
      runnerId, offersReceived, offersAccepted: accepted, offersDeclined: declined,
      offersExpired: expired, offersAwaitingOutcome: offersReceived - resolved,
      resolvedOffers: resolved, acceptanceRate: resolved === 0 ? null : accepted / resolved,
      completedMissions: row.delivered, failedMissions: row.failed, confirmedHandovers: row.handovers,
      evidenceLevel: (resolved < 10 ? "insufficient" : resolved < 30 ? "early" : "established") as
        RunnerReliabilitySummary["evidenceLevel"],
      windowStart: input.windowStart, windowEnd: input.windowEnd,
    };
  }).sort((left, right) => left.runnerId.localeCompare(right.runnerId));
}
