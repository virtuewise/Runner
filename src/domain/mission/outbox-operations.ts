export interface OutboxDeadLetter {
  readonly id: string;
  readonly aggregateId: string;
  readonly eventType: string;
  readonly attempts: number;
  readonly lastErrorCode: string | null;
  readonly deadLetteredAt: string;
  readonly createdAt: string;
}
export interface OutboxOperationalMetrics {
  readonly pending: number;
  readonly leased: number;
  readonly deadLettered: number;
  readonly published: number;
  readonly oldestPendingAgeSeconds: number | null;
  readonly averageDeliveryLatencySeconds: number | null;
}
export type OutboxReplayResult = "replayed" | "already_replayed" | "not_found" | "conflict";
export interface OutboxOperationsStore {
  listDeadLetters(input: { readonly limit: number }): Promise<readonly OutboxDeadLetter[]>;
  getMetrics(): Promise<OutboxOperationalMetrics>;
  replayDeadLetter(input: {
    readonly id: string; readonly actorId: string; readonly reason: string;
    readonly idempotencyKey: string; readonly now: string;
  }): Promise<OutboxReplayResult>;
}
