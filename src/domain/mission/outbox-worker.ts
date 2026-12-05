export interface OutboxMessage {
  readonly id: string; readonly aggregateId: string; readonly eventType: string;
  readonly payload: Readonly<Record<string, unknown>>; readonly attempts: number;
}
export interface OutboxStore {
  claimBatch(input: { now: string; limit: number; leaseSeconds: number }): Promise<readonly OutboxMessage[]>;
  markPublished(input: { id: string; publishedAt: string }): Promise<void>;
  scheduleRetry(input: { id: string; availableAt: string; errorCode: string }): Promise<void>;
  moveToDeadLetter(input: { id: string; failedAt: string; errorCode: string }): Promise<void>;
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
  readonly claimed: number; readonly published: number; readonly retried: number; readonly deadLettered: number;
}
export function validateOutboxPolicy(policy: OutboxPolicy): void {
  if (!Number.isSafeInteger(policy.batchSize) || policy.batchSize < 1 || policy.batchSize > 500 ||
      !Number.isSafeInteger(policy.leaseSeconds) || policy.leaseSeconds < 5 ||
      !Number.isSafeInteger(policy.maxAttempts) || policy.maxAttempts < 1 ||
      !Number.isSafeInteger(policy.baseBackoffSeconds) || policy.baseBackoffSeconds < 1 ||
      !Number.isSafeInteger(policy.maxBackoffSeconds) || policy.maxBackoffSeconds < policy.baseBackoffSeconds)
    throw new Error("Invalid outbox worker policy");
}

export async function processOutboxBatch(input: {
  store: OutboxStore; publisher: OutboxPublisher; policy: OutboxPolicy; now: string;
}): Promise<OutboxBatchResult> {
  const now = Date.parse(input.now), p = input.policy;
  if (!Number.isFinite(now)) throw new Error("Invalid outbox worker timestamp");
  validateOutboxPolicy(p);
  const messages = await input.store.claimBatch({ now: input.now, limit: p.batchSize, leaseSeconds: p.leaseSeconds });
  let published = 0, retried = 0, deadLettered = 0;
  for (const message of messages) {
    try {
      await input.publisher.publish(message);
      await input.store.markPublished({ id: message.id, publishedAt: input.now });
      published += 1;
    } catch {
      const attempts = message.attempts;
      if (attempts >= p.maxAttempts) {
        await input.store.moveToDeadLetter({ id: message.id, failedAt: input.now, errorCode: "publisher_failed" });
        deadLettered += 1;
      } else {
        const delay = Math.min(p.maxBackoffSeconds, p.baseBackoffSeconds * 2 ** Math.min(attempts - 1, 20));
        await input.store.scheduleRetry({ id: message.id, availableAt: new Date(now + delay * 1000).toISOString(),
          errorCode: "publisher_failed" });
        retried += 1;
      }
    }
  }
  return { claimed: messages.length, published, retried, deadLettered };
}
