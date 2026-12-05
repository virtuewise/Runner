import {
  createPostgresOutboxStore,
  type ExecutionPgPool,
} from "../domain/mission/postgres-execution-repository.ts";
import {
  processOutboxBatch,
  validateOutboxPolicy,
  type OutboxBatchResult,
  type OutboxPolicy,
  type OutboxPublisher,
  type OutboxStore,
} from "../domain/mission/outbox-worker.ts";

export const DEFAULT_OUTBOX_POLICY: OutboxPolicy = Object.freeze({
  batchSize: 50,
  leaseSeconds: 60,
  maxAttempts: 8,
  baseBackoffSeconds: 5,
  maxBackoffSeconds: 900,
});

export interface OutboxWorkerRuntimeOptions {
  readonly store: OutboxStore;
  readonly publisher: OutboxPublisher;
  readonly policy?: OutboxPolicy;
  readonly pollIntervalMs?: number;
  readonly now?: () => string;
  readonly onBatch?: (result: OutboxBatchResult) => void;
  /** Required so database and publisher failures are never silently discarded. */
  readonly onError: (error: unknown) => void;
}

export interface RunnerOutboxWorkerOptions extends Omit<OutboxWorkerRuntimeOptions, "store"> {
  readonly pool: ExecutionPgPool;
}

export interface OutboxWorkerHandle {
  /** Stops future polling and waits for the current batch to settle. Safe to call more than once. */
  stop(): Promise<void>;
}

function reportError(callback: (error: unknown) => void, error: unknown): void {
  try {
    callback(error);
  } catch {
    // A failing logger must not terminate the worker loop.
  }
}

/**
 * Runs one outbox batch at a time. The Postgres store's lease and SKIP LOCKED claim
 * make multiple worker processes safe; the publisher must be idempotent by message ID.
 */
export function startOutboxWorker(options: OutboxWorkerRuntimeOptions): OutboxWorkerHandle {
  const policy = options.policy ?? DEFAULT_OUTBOX_POLICY;
  validateOutboxPolicy(policy);
  const pollIntervalMs = options.pollIntervalMs ?? 1_000;
  if (!Number.isSafeInteger(pollIntervalMs) || pollIntervalMs < 1 || pollIntervalMs > 60_000) {
    throw new Error("pollIntervalMs must be an integer between 1 and 60000");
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
      .then(() => processOutboxBatch({
        store: options.store,
        publisher: options.publisher,
        policy,
        now: now(),
      }))
      .then(result => options.onBatch?.(result))
      .catch(error => reportError(options.onError, error))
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
      stopPromise = (async () => {
        await active;
      })();
      return stopPromise;
    },
  };
}

/** Starts the same worker using RUNNER's transactional PostgreSQL outbox store. */
export function startRunnerOutboxWorker(options: RunnerOutboxWorkerOptions): OutboxWorkerHandle {
  const { pool, ...workerOptions } = options;
  return startOutboxWorker({
    ...workerOptions,
    store: createPostgresOutboxStore(pool),
  });
}
