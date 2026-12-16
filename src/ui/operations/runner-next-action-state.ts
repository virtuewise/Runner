export type RunnerNextActionState =
  | "loading"
  | "empty"
  | "live"
  | "stale"
  | "error"
  | "offline"
  | "disabled"
  | "confirmed";

export interface RunnerNextActionStateInput {
  readonly hasAssignment: boolean;
  readonly loadState: "idle" | "loading" | "ready" | "error";
  readonly online: boolean;
  readonly actionDisabled?: boolean;
  readonly serverConfirmed?: boolean;
  readonly lastSyncedAt?: string | null;
  readonly nowMs?: number;
  readonly staleAfterMs?: number;
}

export function resolveRunnerNextActionState({
  hasAssignment,
  loadState,
  online,
  actionDisabled = false,
  serverConfirmed = false,
  lastSyncedAt = null,
  nowMs = Date.now(),
  staleAfterMs = 120_000,
}: RunnerNextActionStateInput): RunnerNextActionState {
  if (loadState === "loading" && !hasAssignment) return "loading";
  if (loadState === "error" && !hasAssignment) return "error";
  if (!hasAssignment) return loadState === "idle" ? "loading" : "empty";
  if (actionDisabled) return "disabled";
  if (serverConfirmed) return "confirmed";
  if (!online) return "offline";
  if (!lastSyncedAt || nowMs - Date.parse(lastSyncedAt) > staleAfterMs) return "stale";
  return "live";
}
