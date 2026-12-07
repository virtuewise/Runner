export interface ExpiredRunnerLocationStore {
  /** Delete at most limit expired latest-location snapshots and return the deleted count. */
  deleteExpiredSnapshots(input: { readonly now: string; readonly limit: number }): Promise<number>;
}

export interface RunnerLocationRetentionPolicy {
  readonly batchSize: number;
}

export const DEFAULT_RUNNER_LOCATION_RETENTION_POLICY: RunnerLocationRetentionPolicy = Object.freeze({
  batchSize: 250,
});

export function validateRunnerLocationRetentionPolicy(policy: RunnerLocationRetentionPolicy): void {
  if (!Number.isSafeInteger(policy.batchSize) || policy.batchSize < 1 || policy.batchSize > 1_000) {
    throw new Error("Runner location retention batchSize must be an integer between 1 and 1000");
  }
}

/** Removes expired latest-position snapshots; this is deletion, never location-history archival. */
export async function purgeExpiredRunnerLocations(input: {
  readonly store: ExpiredRunnerLocationStore;
  readonly now: string;
  readonly policy?: RunnerLocationRetentionPolicy;
}): Promise<number> {
  const timestamp = Date.parse(input.now);
  if (!Number.isFinite(timestamp)) throw new Error("Invalid Runner location retention timestamp");
  const policy = input.policy ?? DEFAULT_RUNNER_LOCATION_RETENTION_POLICY;
  validateRunnerLocationRetentionPolicy(policy);
  return input.store.deleteExpiredSnapshots({
    now: new Date(timestamp).toISOString(),
    limit: policy.batchSize,
  });
}
