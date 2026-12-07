import {
  purgeExpiredRunnerLocations,
  validateRunnerLocationRetentionPolicy,
  type ExpiredRunnerLocationStore,
  type RunnerLocationRetentionPolicy,
} from "../domain/mission/location-retention.ts";

export interface RunnerLocationRetentionWorkerOptions {
  readonly store: ExpiredRunnerLocationStore;
  readonly policy?: RunnerLocationRetentionPolicy;
  readonly pollIntervalMs?: number;
  readonly now?: () => string;
  readonly onBatch?: (deleted: number) => void;
  readonly onError: (error: unknown) => void;
}

export interface RunnerLocationRetentionWorkerHandle {
  /** Stops future cleanup and waits for an active deletion batch. */
  stop(): Promise<void>;
}

function report(callback: (error: unknown) => void, error: unknown): void {
  try { callback(error); } catch { /* A failing logger must not terminate cleanup. */ }
}

/** Bounded, serial, retrying cleanup for expired location snapshots. */
export function startRunnerLocationRetentionWorker(
  options: RunnerLocationRetentionWorkerOptions,
): RunnerLocationRetentionWorkerHandle {
  const policy = options.policy;
  if (policy) validateRunnerLocationRetentionPolicy(policy);
  const pollIntervalMs = options.pollIntervalMs ?? 60_000;
  if (!Number.isSafeInteger(pollIntervalMs) || pollIntervalMs < 1_000 || pollIntervalMs > 3_600_000) {
    throw new Error("Runner location retention pollIntervalMs must be between 1000 and 3600000");
  }
  const now = options.now ?? (() => new Date().toISOString());
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active: Promise<void> | undefined;
  let stopPromise: Promise<void> | undefined;

  const schedule = () => {
    if (stopped) return;
    timer = setTimeout(() => {
      timer = undefined;
      void runBatch();
    }, pollIntervalMs);
  };
  const runBatch = (): Promise<void> | undefined => {
    if (stopped || active) return active;
    const current = Promise.resolve()
      .then(() => purgeExpiredRunnerLocations({ store: options.store, now: now(), ...(policy ? { policy } : {}) }))
      .then(deleted => options.onBatch?.(deleted))
      .catch(error => report(options.onError, error))
      .finally(() => {
        active = undefined;
        schedule();
      });
    active = current;
    return current;
  };

  void runBatch();
  return {
    stop(): Promise<void> {
      if (stopPromise) return stopPromise;
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
      stopPromise = (async () => { await active; })();
      return stopPromise;
    },
  };
}
