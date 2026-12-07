export interface OutboxMessage {
  readonly id: string; readonly aggregateId: string; readonly eventType: string;
  readonly payload: Readonly<Record<string, unknown>>; readonly attempts: number; readonly leaseToken: string;
}
export interface OutboxStore {
  claimBatch(input: { now: string; limit: number; leaseSeconds: number }): Promise<readonly OutboxMessage[]>;
  markPublished(input: { id: string; leaseToken: string; publishedAt: string }): Promise<boolean>;
  scheduleRetry(input: { id: string; leaseToken: string; availableAt: string; errorCode: string }): Promise<boolean>;
  moveToDeadLetter(input: { id: string; leaseToken: string; failedAt: string; errorCode: string }): Promise<boolean>;
}
export interface OutboxPublisher {
  /** Delivery is at-least-once; implementations must deduplicate using message.id. */
  publish(message: OutboxMessage): Promise<void>;
}
export interface OutboxPolicy {
  readonly batchSize: number; readonly leaseSeconds: number; readonly maxAttempts: number;
  readonly baseBackoffSeconds: number; readonly maxBackoffSeconds: number;
}
export interface OutboxBatchResult {
  readonly claimed: number; readonly published: number; readonly retried: number; readonly deadLettered: number; readonly leaseLost: number;
}
export function validateOutboxPolicy(policy: OutboxPolicy): void {
  if (!Number.isSafeInteger(policy.batchSize) || policy.batchSize < 1 || policy.batchSize > 500 ||
      !Number.isSafeInteger(policy.leaseSeconds) || policy.leaseSeconds < 5 ||
      !Number.isSafeInteger(policy.maxAttempts) || policy.maxAttempts < 1 ||
      !Number.isSafeInteger(policy.baseBackoffSeconds) || policy.baseBackoffSeconds < 1 ||
      !Number.isSafeInteger(policy.maxBackoffSeconds) || policy.maxBackoffSeconds < policy.baseBackoffSeconds)
    throw new Error("Invalid outbox worker policy");
}

function calculateRetryDelaySeconds(messageId: string, attempts: number, policy: OutboxPolicy): number {
  const exponential = Math.min(policy.maxBackoffSeconds,
    policy.baseBackoffSeconds * 2 ** Math.min(attempts - 1, 20));
  let hash = 2166136261;
  for (let index = 0; index < messageId.length; index += 1) {
    hash ^= messageId.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  // Stable 50–100% jitter avoids synchronized retry storms while keeping tests reproducible.
  const jitter = 0.5 + ((hash >>> 0) / 0xffffffff) * 0.5;
  return Math.max(1, Math.floor(exponential * jitter));
}

export async function processOutboxBatch(input: {
  store: OutboxStore; publisher: OutboxPublisher; policy: OutboxPolicy; now: string;
}): Promise<OutboxBatchResult> {
  const now = Date.parse(input.now), p = input.policy;
  if (!Number.isFinite(now)) throw new Error("Invalid outbox worker timestamp");
  validateOutboxPolicy(p);
  const messages = await input.store.claimBatch({ now: input.now, limit: p.batchSize, leaseSeconds: p.leaseSeconds });
  let published = 0, retried = 0, deadLettered = 0, leaseLost = 0;
  for (const message of messages) {
    let publishFailed = false;
    try {
      await input.publisher.publish(message);
    } catch {
      publishFailed = true;
    }

    if (!publishFailed) {
      const acknowledged = await input.store.markPublished({
        id: message.id, leaseToken: message.leaseToken, publishedAt: input.now,
      });
      if (acknowledged) published += 1;
      else leaseLost += 1;
      continue;
    }

    const attempts = message.attempts;
    if (attempts >= p.maxAttempts) {
      const acknowledged = await input.store.moveToDeadLetter({
        id: message.id, leaseToken: message.leaseToken, failedAt: input.now, errorCode: "publisher_failed",
      });
      if (acknowledged) deadLettered += 1;
      else leaseLost += 1;
    } else {
      const delay = calculateRetryDelaySeconds(message.id, attempts, p);
      const acknowledged = await input.store.scheduleRetry({
        id: message.id, leaseToken: message.leaseToken,
        availableAt: new Date(now + delay * 1000).toISOString(), errorCode: "publisher_failed",
      });
      if (acknowledged) retried += 1;
      else leaseLost += 1;
    }
  }
  return { claimed: messages.length, published, retried, deadLettered, leaseLost };
}
