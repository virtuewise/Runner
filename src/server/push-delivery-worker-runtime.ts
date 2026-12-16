import {
  processPushDeliveries,
  processPushReceipts,
  validatePushDeliveryPolicy,
  type PushDeliveryBatchResult,
  type PushDeliveryPolicy,
  type PushDeliveryStore,
  type PushTransport,
} from "../domain/mission/push-notifications.ts";
import type { OutboxWorkerHandle } from "./outbox-worker-runtime.ts";

export interface PushDeliveryBatchSummary {
  readonly delivery: PushDeliveryBatchResult;
  readonly receipts: { readonly checked: number; readonly failed: number; readonly pending: number };
}

/** One delivery batch followed by one receipt batch; safe to run from cron or a loop. */
export async function runPushDeliveryOnce(input: {
  readonly store: PushDeliveryStore;
  readonly transport: PushTransport;
  readonly now: string;
  readonly policy?: PushDeliveryPolicy;
}): Promise<PushDeliveryBatchSummary> {
  const delivery = await processPushDeliveries(input);
  const receipts = await processPushReceipts(input);
  return { delivery, receipts };
}

export interface PushDeliveryWorkerOptions {
  readonly store: PushDeliveryStore;
  readonly transport: PushTransport;
  readonly policy?: PushDeliveryPolicy;
  readonly pollIntervalMs?: number;
  readonly now?: () => string;
  readonly onBatch?: (summary: PushDeliveryBatchSummary) => void;
  readonly onError: (error: unknown) => void;
}

/**
 * Polls the push delivery queue. PostgreSQL lease fencing with SKIP LOCKED makes
 * concurrent workers safe; delivery is at-least-once and deduplicated per device.
 */
export function startPushDeliveryWorker(options: PushDeliveryWorkerOptions): OutboxWorkerHandle {
  const policy = options.policy;
  if (policy) validatePushDeliveryPolicy(policy);
  const pollIntervalMs = options.pollIntervalMs ?? 15_000;
  if (!Number.isSafeInteger(pollIntervalMs) || pollIntervalMs < 1_000 || pollIntervalMs > 3_600_000)
    throw new Error("Push delivery pollIntervalMs must be between 1000 and 3600000");
  const now = options.now ?? (() => new Date().toISOString());

  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active: Promise<void> | undefined;
  let stopPromise: Promise<void> | undefined;

  const report = (error: unknown) => {
    try { options.onError(error); } catch { /* A failing logger must not stop the loop. */ }
  };

  const run = (): Promise<void> => {
    const current = Promise.resolve()
      .then(() => runPushDeliveryOnce({
        store: options.store, transport: options.transport, now: now(),
        ...(policy ? { policy } : {}),
      }))
      .then(summary => options.onBatch?.(summary))
      .catch(report)
      .finally(() => {
        active = undefined;
        schedule();
      });
    active = current;
    return current;
  };

  const schedule = () => {
    if (stopped) return;
    timer = setTimeout(() => { timer = undefined; void run(); }, pollIntervalMs);
  };

  void run();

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
