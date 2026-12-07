import type { DispatcherQueueItem } from "./network-operations-queries.ts";

export type DispatcherQueueFilter =
  | "all"
  | "priority"
  | "unassigned"
  | "offer_pending"
  | "location_gap"
  | "overdue";

export interface DispatcherQueueSummary {
  readonly activeLegs: number;
  readonly priority: number;
  readonly unassigned: number;
  readonly offersPending: number;
  readonly locationGaps: number;
  readonly overdue: number;
  readonly oldestMissionAgeSeconds: number;
}

const PRIORITY_STATUSES = new Set(["safety_hold", "customs_hold", "disputed"]);
const TERMINAL_LEG_STATUSES = new Set(["delivered", "cancelled", "failed"]);

function isOverdue(item: DispatcherQueueItem, nowMs: number): boolean {
  if (TERMINAL_LEG_STATUSES.has(item.legStatus)) return false;
  if (!item.serviceWindowEnd) return false;
  const deadline = Date.parse(item.serviceWindowEnd);
  return Number.isFinite(deadline) && deadline < nowMs;
}

export function summarizeDispatcherQueue(
  items: readonly DispatcherQueueItem[],
  now: string | number = Date.now(),
): DispatcherQueueSummary {
  const nowMs = typeof now === "number" ? now : Date.parse(now);
  if (!Number.isFinite(nowMs)) throw new Error("Invalid dispatcher queue summary time");

  let priority = 0;
  let unassigned = 0;
  let offersPending = 0;
  let locationGaps = 0;
  let overdue = 0;
  let oldestMissionAgeSeconds = 0;

  for (const item of items) {
    if (PRIORITY_STATUSES.has(item.missionStatus)) priority++;
    if (!item.assignedRunnerId) unassigned++;
    if (item.activeOfferStatus === "offered") offersPending++;
    if (item.assignedRunnerId && item.runnerLocationStatus !== "fresh" && !TERMINAL_LEG_STATUSES.has(item.legStatus)) locationGaps++;
    if (isOverdue(item, nowMs)) overdue++;

    const createdAt = Date.parse(item.missionCreatedAt);
    if (Number.isFinite(createdAt)) {
      oldestMissionAgeSeconds = Math.max(
        oldestMissionAgeSeconds,
        Math.max(0, Math.floor((nowMs - createdAt) / 1000)),
      );
    }
  }

  return {
    activeLegs: items.length,
    priority,
    unassigned,
    offersPending,
    locationGaps,
    overdue,
    oldestMissionAgeSeconds,
  };
}

export function filterDispatcherQueue(
  items: readonly DispatcherQueueItem[],
  filter: DispatcherQueueFilter,
  now: string | number = Date.now(),
): readonly DispatcherQueueItem[] {
  const nowMs = typeof now === "number" ? now : Date.parse(now);
  if (!Number.isFinite(nowMs)) throw new Error("Invalid dispatcher queue filter time");

  switch (filter) {
    case "all":
      return items;
    case "priority":
      return items.filter(item => PRIORITY_STATUSES.has(item.missionStatus));
    case "unassigned":
      return items.filter(item => !item.assignedRunnerId);
    case "offer_pending":
      return items.filter(item => item.activeOfferStatus === "offered");
    case "location_gap":
      return items.filter(item => Boolean(item.assignedRunnerId) && item.runnerLocationStatus !== "fresh" && !TERMINAL_LEG_STATUSES.has(item.legStatus));
    case "overdue":
      return items.filter(item => isOverdue(item, nowMs));
  }
}
