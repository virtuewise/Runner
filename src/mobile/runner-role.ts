export type RunnerRole = "requester" | "runner" | "dispatcher" | "trust_operator";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseRunnerRole(appMetadata: unknown): RunnerRole | null {
  if (!isRecord(appMetadata)) return null;
  const role = appMetadata.runner_role;
  return role === "requester" || role === "runner" || role === "dispatcher" || role === "trust_operator"
    ? role
    : null;
}
