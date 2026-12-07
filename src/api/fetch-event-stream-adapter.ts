import type { ApiEventStreamResponse, ApiSessionOptions } from "./api-session.ts";

async function* emptyChunks(): AsyncIterable<string> {
  yield* [];
}

/**
 * Adapts a Fetch implementation with WHATWG ReadableStream support to Runner's
 * decoded-text transport contract. Authentication and URL policy remain owned
 * by createApiSession; this adapter only owns byte streaming and cancellation.
 */
export function createFetchEventStreamAdapter(
  fetchImpl: typeof fetch,
): NonNullable<ApiSessionOptions["openEventStream"]> {
  return async (input, init): Promise<ApiEventStreamResponse> => {
    const response = await fetchImpl(input, {
      method: "GET",
      headers: init.headers,
      signal: init.signal,
      cache: "no-store",
    });
    const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
    if (response.status !== 200 || !contentType.startsWith("text/event-stream")) {
      if (response.body) await response.body.cancel().catch(() => undefined);
      return { status: response.status, headers: response.headers, chunks: emptyChunks() };
    }
    if (!response.body) throw new Error("EVENT_STREAM_BODY_UNAVAILABLE");

    const chunks = (async function* (): AsyncIterable<string> {
      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      let completed = false;
      try {
        while (true) {
          const result = await reader.read();
          if (result.done) {
            completed = true;
            break;
          }
          const decoded = decoder.decode(result.value, { stream: true });
          if (decoded) yield decoded;
        }
        const remainder = decoder.decode();
        if (remainder) yield remainder;
      } finally {
        if (!completed) await reader.cancel().catch(() => undefined);
        reader.releaseLock();
      }
    })();

    return { status: response.status, headers: response.headers, chunks };
  };
}
