/**
 * Runner push notification domain: device registration validation, delivery
 * leases, retry/back-off, Expo ticket and receipt handling.
 *
 * Delivery is at-least-once. The store claims rows with a fencing lease token so
 * overlapping cron invocations or workers never acknowledge each other's work.
 * Notification content is resolved server-side (Supabase trigger) and never
 * includes coordinates, tokens or evidence.
 */

export const PUSH_PLATFORM_VALUES = ["android", "ios"] as const;
export type PushPlatform = (typeof PUSH_PLATFORM_VALUES)[number];

export type PushDisableReason =
  | "device_not_registered"
  | "invalid_credentials"
  | "user_revoked";

const EXPO_TOKEN_PATTERN = /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{8,128}\]$/;
const DEVICE_ID_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;
const MAX_DEVICES_PER_USER = 10;

export interface PushDeviceRegistration {
  readonly deviceId: string;
  readonly token: string;
  readonly platform: PushPlatform;
}

export interface PushDeviceView {
  readonly deviceId: string;
  readonly platform: PushPlatform;
  readonly enabled: boolean;
  readonly disabledReason: PushDisableReason | null;
  readonly createdAt: string;
  readonly lastSeenAt: string;
}

export function parsePushDeviceRegistration(body: unknown): PushDeviceRegistration | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const input = body as Record<string, unknown>;
  if (typeof input.deviceId !== "string" || !DEVICE_ID_PATTERN.test(input.deviceId)) return null;
  if (typeof input.token !== "string" || !EXPO_TOKEN_PATTERN.test(input.token)) return null;
  if (typeof input.platform !== "string" ||
      !(PUSH_PLATFORM_VALUES as readonly string[]).includes(input.platform)) return null;
  return { deviceId: input.deviceId, token: input.token, platform: input.platform as PushPlatform };
}

export function parseDeviceId(value: unknown): string | null {
  return typeof value === "string" && DEVICE_ID_PATTERN.test(value) ? value : null;
}

export function maxPushDevicesPerUser(): number {
  return MAX_DEVICES_PER_USER;
}

export interface PushDeviceStore {
  register(input: { readonly userId: string; readonly registration: PushDeviceRegistration; readonly now: string }): Promise<PushDeviceView>;
  revoke(input: { readonly userId: string; readonly deviceId: string; readonly now: string }): Promise<boolean>;
  list(userId: string): Promise<readonly PushDeviceView[]>;
}

export interface PushDelivery {
  readonly id: string;
  readonly leaseToken: string;
  readonly attempts: number;
  readonly deviceRowId: string;
  readonly expoPushToken: string;
  readonly route: string;
  readonly title: string;
  readonly body: string;
  readonly eventType: string;
}

export interface PushReceiptRef {
  readonly id: string;
  readonly receiptId: string;
}

export interface PushDeliveryStore {
  claimDue(input: { readonly now: string; readonly limit: number; readonly leaseSeconds: number }): Promise<readonly PushDelivery[]>;
  markSent(input: { readonly id: string; readonly leaseToken: string; readonly sentAt: string; readonly receiptId: string | null }): Promise<boolean>;
  scheduleRetry(input: { readonly id: string; readonly leaseToken: string; readonly availableAt: string; readonly errorCode: string }): Promise<boolean>;
  fail(input: { readonly id: string; readonly leaseToken: string; readonly failedAt: string; readonly errorCode: string }): Promise<boolean>;
  disableDevice(input: { readonly deviceRowId: string; readonly reason: PushDisableReason; readonly at: string }): Promise<void>;
  claimReceipts(input: {
    readonly now: string; readonly limit: number; readonly maxAttempts: number; readonly delaySeconds: number;
  }): Promise<readonly PushReceiptRef[]>;
  recordReceipt(input: {
    readonly id: string; readonly checkedAt: string; readonly outcome: "ok" | "device_not_registered" | "failed";
  }): Promise<void>;
}

export interface ExpoPushMessage {
  readonly to: string;
  readonly title: string;
  readonly body: string;
  readonly data: { readonly route: string; readonly eventType: string };
  readonly sound: "default";
  readonly priority: "high";
  readonly channelId: "runner-alerts";
  readonly ttl: number;
}

export interface ExpoPushTicket {
  readonly status: "ok" | "error";
  readonly id?: string;
  readonly errorCode?: string;
}

export interface ExpoPushReceipt {
  readonly status: "ok" | "error";
  readonly errorCode?: string;
}

export interface PushTransport {
  /** Maximum 100 messages per call, matching the Expo Push API batch limit. */
  send(messages: readonly ExpoPushMessage[]): Promise<readonly ExpoPushTicket[]>;
  receipts(ids: readonly string[]): Promise<ReadonlyMap<string, ExpoPushReceipt>>;
}

export interface PushDeliveryPolicy {
  readonly batchSize: number;
  readonly leaseSeconds: number;
  readonly maxAttempts: number;
  readonly baseBackoffSeconds: number;
  readonly maxBackoffSeconds: number;
  readonly receiptDelaySeconds: number;
  readonly maxReceiptAttempts: number;
}

export const DEFAULT_PUSH_DELIVERY_POLICY: PushDeliveryPolicy = Object.freeze({
  batchSize: 50,
  leaseSeconds: 60,
  maxAttempts: 5,
  baseBackoffSeconds: 30,
  maxBackoffSeconds: 900,
  receiptDelaySeconds: 60,
  maxReceiptAttempts: 5,
});

export const EXPO_PUSH_BATCH_LIMIT = 100;

const PERMANENT_TICKET_ERRORS = new Set(["DeviceNotRegistered", "InvalidCredentials", "MessageTooBig", "InvalidArgument"]);

export function validatePushDeliveryPolicy(policy: PushDeliveryPolicy): void {
  if (!Number.isSafeInteger(policy.batchSize) || policy.batchSize < 1 || policy.batchSize > EXPO_PUSH_BATCH_LIMIT ||
      !Number.isSafeInteger(policy.leaseSeconds) || policy.leaseSeconds < 5 ||
      !Number.isSafeInteger(policy.maxAttempts) || policy.maxAttempts < 1 ||
      !Number.isSafeInteger(policy.baseBackoffSeconds) || policy.baseBackoffSeconds < 1 ||
      !Number.isSafeInteger(policy.maxBackoffSeconds) || policy.maxBackoffSeconds < policy.baseBackoffSeconds ||
      !Number.isSafeInteger(policy.receiptDelaySeconds) || policy.receiptDelaySeconds < 0 ||
      !Number.isSafeInteger(policy.maxReceiptAttempts) || policy.maxReceiptAttempts < 1) {
    throw new Error("Invalid push delivery policy");
  }
}

function backoffSeconds(id: string, attempts: number, policy: PushDeliveryPolicy): number {
  const exponential = Math.min(policy.maxBackoffSeconds,
    policy.baseBackoffSeconds * 2 ** Math.min(Math.max(attempts - 1, 0), 20));
  let hash = 2166136261;
  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  const jitter = 0.5 + ((hash >>> 0) / 0xffffffff) * 0.5;
  return Math.max(1, Math.floor(exponential * jitter));
}

export function toExpoPushMessage(delivery: PushDelivery): ExpoPushMessage {
  return {
    to: delivery.expoPushToken,
    title: delivery.title,
    body: delivery.body,
    data: { route: delivery.route, eventType: delivery.eventType },
    sound: "default",
    priority: "high",
    channelId: "runner-alerts",
    ttl: 3_600,
  };
}

export interface PushDeliveryBatchResult {
  readonly claimed: number;
  readonly sent: number;
  readonly retried: number;
  readonly failed: number;
  readonly leaseLost: number;
  readonly devicesDisabled: number;
}

function isFiniteTimestamp(value: string): boolean {
  return Number.isFinite(Date.parse(value));
}

/**
 * Sends one batch of due deliveries. Transport failures retry the whole batch
 * with per-row back-off. Permanent Expo ticket errors disable the device.
 */
export async function processPushDeliveries(input: {
  readonly store: PushDeliveryStore;
  readonly transport: PushTransport;
  readonly now: string;
  readonly policy?: PushDeliveryPolicy;
}): Promise<PushDeliveryBatchResult> {
  const policy = input.policy ?? DEFAULT_PUSH_DELIVERY_POLICY;
  validatePushDeliveryPolicy(policy);
  if (!isFiniteTimestamp(input.now)) throw new Error("Invalid push delivery timestamp");
  const nowMs = Date.parse(input.now);

  const due = await input.store.claimDue({
    now: input.now, limit: Math.min(policy.batchSize, EXPO_PUSH_BATCH_LIMIT), leaseSeconds: policy.leaseSeconds,
  });
  const result = { claimed: due.length, sent: 0, retried: 0, failed: 0, leaseLost: 0, devicesDisabled: 0 };
  if (due.length === 0) return result;

  let tickets: readonly ExpoPushTicket[] = [];
  let transportFailed = false;
  try {
    tickets = await input.transport.send(due.map(toExpoPushMessage));
    if (tickets.length !== due.length) transportFailed = true;
  } catch {
    transportFailed = true;
  }

  for (const [index, delivery] of due.entries()) {
    const ticket = transportFailed ? undefined : tickets[index];
    if (ticket?.status === "ok") {
      const receiptId = typeof ticket.id === "string" && ticket.id.length <= 128 ? ticket.id : null;
      if (await input.store.markSent({
        id: delivery.id, leaseToken: delivery.leaseToken, sentAt: input.now, receiptId,
      })) result.sent += 1;
      else result.leaseLost += 1;
      continue;
    }

    const errorCode = transportFailed ? "transport_unavailable" : ticket?.errorCode ?? "unknown_ticket_error";
    if (!transportFailed && PERMANENT_TICKET_ERRORS.has(errorCode)) {
      if (errorCode === "DeviceNotRegistered" || errorCode === "InvalidCredentials") {
        const reason: PushDisableReason = errorCode === "DeviceNotRegistered"
          ? "device_not_registered" : "invalid_credentials";
        await input.store.disableDevice({ deviceRowId: delivery.deviceRowId, reason, at: input.now });
        result.devicesDisabled += 1;
      }
      if (await input.store.fail({ id: delivery.id, leaseToken: delivery.leaseToken, failedAt: input.now, errorCode }))
        result.failed += 1;
      else result.leaseLost += 1;
      continue;
    }

    if (delivery.attempts >= policy.maxAttempts) {
      if (await input.store.fail({ id: delivery.id, leaseToken: delivery.leaseToken, failedAt: input.now, errorCode }))
        result.failed += 1;
      else result.leaseLost += 1;
      continue;
    }
    const delay = backoffSeconds(delivery.id, delivery.attempts, policy);
    const availableAt = new Date(nowMs + delay * 1000).toISOString();
    if (await input.store.scheduleRetry({
      id: delivery.id, leaseToken: delivery.leaseToken, availableAt, errorCode,
    })) result.retried += 1;
    else result.leaseLost += 1;
  }
  return result;
}

/**
 * Checks Expo delivery receipts for tickets accepted earlier. Receipts that are
 * not yet available are released for a later pass up to the attempt limit.
 */
export async function processPushReceipts(input: {
  readonly store: PushDeliveryStore;
  readonly transport: PushTransport;
  readonly now: string;
  readonly policy?: PushDeliveryPolicy;
}): Promise<{ readonly checked: number; readonly failed: number; readonly pending: number }> {
  const policy = input.policy ?? DEFAULT_PUSH_DELIVERY_POLICY;
  validatePushDeliveryPolicy(policy);
  if (!isFiniteTimestamp(input.now)) throw new Error("Invalid push receipt timestamp");

  const refs = await input.store.claimReceipts({
    now: input.now, limit: Math.min(policy.batchSize, EXPO_PUSH_BATCH_LIMIT),
    maxAttempts: policy.maxReceiptAttempts, delaySeconds: policy.receiptDelaySeconds,
  });
  const result = { checked: 0, failed: 0, pending: 0 };
  if (refs.length === 0) return result;

  let receipts: ReadonlyMap<string, ExpoPushReceipt>;
  try {
    receipts = await input.transport.receipts(refs.map(ref => ref.receiptId));
  } catch {
    // Attempts were counted at claim time; missing receipts are retried until the attempt limit.
    throw new Error("PUSH_RECEIPTS_UNAVAILABLE");
  }

  for (const ref of refs) {
    const receipt = receipts.get(ref.receiptId);
    if (!receipt) {
      result.pending += 1;
      continue;
    }
    if (receipt.status === "ok") {
      await input.store.recordReceipt({ id: ref.id, checkedAt: input.now, outcome: "ok" });
      result.checked += 1;
      continue;
    }
    const outcome = receipt.errorCode === "DeviceNotRegistered" ? "device_not_registered" : "failed";
    await input.store.recordReceipt({ id: ref.id, checkedAt: input.now, outcome });
    result.failed += 1;
  }
  return result;
}
