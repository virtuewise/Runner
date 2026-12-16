import type {
  ExpoPushMessage,
  ExpoPushReceipt,
  ExpoPushTicket,
  PushTransport,
} from "../domain/mission/push-notifications.ts";
import { EXPO_PUSH_BATCH_LIMIT } from "../domain/mission/push-notifications.ts";

type FetchLike = typeof fetch;

export const EXPO_PUSH_SEND_URL = "https://exp.host/--/api/v2/push/send";
export const EXPO_PUSH_RECEIPTS_URL = "https://exp.host/--/api/v2/push/getReceipts";
const MAX_RESPONSE_BYTES = 1_048_576;
const EXPO_REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorCodeOf(value: unknown): string | undefined {
  if (!isRecord(value) || !isRecord(value.details)) return undefined;
  const code = value.details.error;
  return typeof code === "string" && /^[A-Za-z]{3,64}$/.test(code) ? code : undefined;
}

async function readBoundedJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text.length > MAX_RESPONSE_BYTES) throw new Error("PUSH_PROVIDER_RESPONSE_TOO_LARGE");
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("PUSH_PROVIDER_INVALID_RESPONSE");
  }
}

/**
 * Expo Push API adapter. Tokens are sent only in the request body; the optional
 * access token is sent only in the Authorization header and never logged.
 */
export function createExpoPushTransport(options: {
  readonly accessToken?: string;
  readonly fetchImpl?: FetchLike;
} = {}): PushTransport {
  const accessToken = options.accessToken?.trim() || undefined;
  if (accessToken && accessToken.length > 1024) throw new Error("RUNNER_EXPO_ACCESS_TOKEN is too long");
  const fetcher = options.fetchImpl ?? fetch;

  const post = async (url: string, body: unknown, signalTimeoutMs: number): Promise<unknown> => {
    const response = await fetcher(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        "accept-encoding": "gzip, deflate",
        ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(signalTimeoutMs),
    });
    const payload = await readBoundedJson(response);
    if (!response.ok) throw new Error("PUSH_PROVIDER_UNAVAILABLE");
    if (!isRecord(payload)) throw new Error("PUSH_PROVIDER_INVALID_RESPONSE");
    return payload;
  };

  return {
    async send(messages: readonly ExpoPushMessage[]): Promise<readonly ExpoPushTicket[]> {
      if (messages.length < 1 || messages.length > EXPO_PUSH_BATCH_LIMIT)
        throw new Error("Expo push batches must contain 1 to 100 messages");
      const payload = await post(EXPO_PUSH_SEND_URL, messages, 10_000);
      const data = isRecord(payload) ? payload.data : undefined;
      if (!Array.isArray(data)) throw new Error("PUSH_PROVIDER_INVALID_RESPONSE");
      return data.map(ticket => {
        if (!isRecord(ticket) || (ticket.status !== "ok" && ticket.status !== "error"))
          throw new Error("PUSH_PROVIDER_INVALID_RESPONSE");
        if (ticket.status === "ok") {
          return typeof ticket.id === "string" && EXPO_REQUEST_ID.test(ticket.id)
            ? { status: "ok" as const, id: ticket.id }
            : { status: "ok" as const };
        }
        const code = errorCodeOf(ticket);
        return code ? { status: "error" as const, errorCode: code } : { status: "error" as const };
      });
    },

    async receipts(ids: readonly string[]): Promise<ReadonlyMap<string, ExpoPushReceipt>> {
      const unique = Array.from(new Set(ids)).filter(id => EXPO_REQUEST_ID.test(id));
      if (unique.length === 0) return new Map();
      if (unique.length > EXPO_PUSH_BATCH_LIMIT) throw new Error("Expo receipt batches must contain at most 100 ids");
      const payload = await post(EXPO_PUSH_RECEIPTS_URL, { ids: unique }, 10_000);
      const data = isRecord(payload) ? payload.data : undefined;
      if (!isRecord(data)) throw new Error("PUSH_PROVIDER_INVALID_RESPONSE");
      const receipts = new Map<string, ExpoPushReceipt>();
      for (const [id, receipt] of Object.entries(data)) {
        if (!isRecord(receipt) || (receipt.status !== "ok" && receipt.status !== "error")) continue;
        const code = errorCodeOf(receipt);
        receipts.set(id, receipt.status === "ok"
          ? { status: "ok" }
          : code ? { status: "error", errorCode: code } : { status: "error" });
      }
      return receipts;
    },
  };
}
