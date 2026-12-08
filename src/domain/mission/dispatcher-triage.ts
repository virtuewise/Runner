import type { DispatcherQueueItem } from "./network-operations-queries.ts";

export type DispatcherTriageLevel = "critical" | "urgent" | "attention" | "watch" | "standard";
export type DispatcherTriageReason =
  | "safety_hold"
  | "customs_hold"
  | "disputed"
  | "service_window_breached"
  | "runner_unassigned"
  | "offer_pending"
  | "location_visibility_gap";

export interface DispatcherTriageAssessment {
  readonly level: DispatcherTriageLevel;
  readonly label: string;
  readonly reasons: readonly DispatcherTriageReason[];
}

const TERMINAL_LEG_STATUSES = new Set(["delivered", "cancelled", "failed"]);
const PRIORITY_MISSION_STATUSES = new Set(["safety_hold", "customs_hold", "disputed"]);

function isOverdue(item: DispatcherQueueItem, nowMs: number): boolean {
  if (TERMINAL_LEG_STATUSES.has(item.legStatus) || !item.serviceWindowEnd) return false;
  const deadline = Date.parse(item.serviceWindowEnd);
  return Number.isFinite(deadline) && deadline < nowMs;
}

/**
 * Explainable triage only: it orders records for human review and never assigns,
 * rejects or changes mission state. Reasons are direct observations from the
 * authorized dispatcher queue; no synthetic prediction or reputation score.
 */
export function assessDispatcherTriage(
  item: DispatcherQueueItem,
  now: string | number = Date.now(),
): DispatcherTriageAssessment {
  const nowMs = typeof now === "number" ? now : Date.parse(now);
  if (!Number.isFinite(nowMs)) throw new Error("Invalid dispatcher triage time");

  const reasons: DispatcherTriageReason[] = [];
  if (item.missionStatus === "safety_hold") reasons.push("safety_hold");
  if (item.missionStatus === "customs_hold") reasons.push("customs_hold");
  if (item.missionStatus === "disputed") reasons.push("disputed");
  if (isOverdue(item, nowMs)) reasons.push("service_window_breached");
  if (!item.assignedRunnerId) reasons.push("runner_unassigned");
  if (item.activeOfferStatus === "offered") reasons.push("offer_pending");
  if (item.assignedRunnerId && item.runnerLocationStatus !== "fresh" &&
      !TERMINAL_LEG_STATUSES.has(item.legStatus)) reasons.push("location_visibility_gap");

  const level: DispatcherTriageLevel = PRIORITY_MISSION_STATUSES.has(item.missionStatus)
    ? "critical"
    : reasons.includes("service_window_breached")
      ? "urgent"
      : reasons.some(reason => reason === "runner_unassigned" || reason === "offer_pending")
        ? "attention"
        : reasons.includes("location_visibility_gap")
          ? "watch"
          : "standard";

  return {
    level,
    label: level === "critical" ? "CRITICAL REVIEW"
      : level === "urgent" ? "TIME WINDOW BREACHED"
        : level === "attention" ? "ACTION REQUIRED"
          : level === "watch" ? "VISIBILITY WATCH" : "STANDARD",
    reasons,
  };
}

const LEVEL_ORDER: Readonly<Record<DispatcherTriageLevel, number>> = {
  critical: 0,
  urgent: 1,
  attention: 2,
  watch: 3,
  standard: 4,
};

/** Stable, deterministic ordering for dispatcher review; source records are unchanged. */
export function rankDispatcherQueueForTriage(
  items: readonly DispatcherQueueItem[],
  now: string | number = Date.now(),
): readonly DispatcherQueueItem[] {
  const nowMs = typeof now === "number" ? now : Date.parse(now);
  if (!Number.isFinite(nowMs)) throw new Error("Invalid dispatcher triage time");

  return items.map((item, index) => ({
    item,
    index,
    assessment: assessDispatcherTriage(item, nowMs),
  })).sort((left, right) => {
    const levelDifference = LEVEL_ORDER[left.assessment.level] - LEVEL_ORDER[right.assessment.level];
    if (levelDifference !== 0) return levelDifference;

    const leftDeadline = left.item.serviceWindowEnd ? Date.parse(left.item.serviceWindowEnd) : Number.POSITIVE_INFINITY;
    const rightDeadline = right.item.serviceWindowEnd ? Date.parse(right.item.serviceWindowEnd) : Number.POSITIVE_INFINITY;
    const safeLeftDeadline = Number.isFinite(leftDeadline) ? leftDeadline : Number.POSITIVE_INFINITY;
    const safeRightDeadline = Number.isFinite(rightDeadline) ? rightDeadline : Number.POSITIVE_INFINITY;
    if (safeLeftDeadline !== safeRightDeadline) return safeLeftDeadline - safeRightDeadline;

    const createdDifference = Date.parse(left.item.missionCreatedAt) - Date.parse(right.item.missionCreatedAt);
    if (Number.isFinite(createdDifference) && createdDifference !== 0) return createdDifference;
    return left.index - right.index;
  }).map(entry => entry.item);
}
