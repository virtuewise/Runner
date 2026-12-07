import type { MissionEventReplayPage, MissionEventReplayItem } from "../domain/mission/network-operations-queries.ts";

export interface MissionEventStreamOptions {
  readonly afterSequence: number;
  readonly signal: AbortSignal;
  readonly readPage: (afterSequence: number, limit: number) => Promise<MissionEventReplayPage | null>;
  readonly pollIntervalMs?: number;
  readonly heartbeatIntervalMs?: number;
  readonly maxDurationMs?: number;
}

const MAX_PAGE_SIZE = 100;
const MAX_ACTIVE_STREAMS = 100;
let activeStreams = 0;
const DEFAULT_POLL_INTERVAL_MS = 1_000;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 15_000;
const DEFAULT_MAX_DURATION_MS = 5 * 60_000;

function boundedInteger(value: number, name: string, minimum: number, maximum: number): number {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${name} must be an integer between ${minimum} and ${maximum}`);
  }
  return value;
}

function waitFor(delayMs: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise(resolve => {
    const finish = (continueStream: boolean) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      resolve(continueStream);
    };
    const onAbort = () => finish(false);
    const timer = setTimeout(() => finish(true), delayMs);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function encodeEvent(event: MissionEventReplayItem): Uint8Array {
  return new TextEncoder().encode(
    `id: ${event.sequence}\nevent: mission\ndata: ${JSON.stringify(event)}\n\n`,
  );
}

/**
 * Bounded Server-Sent Events transport over the durable mission event log.
 * Each pull reads at most 100 metadata-only events and emits one event at a time,
 * allowing Web Streams backpressure to govern database polling.
 */
export function createMissionEventStream(options: MissionEventStreamOptions): Response {
  const afterSequence = boundedInteger(options.afterSequence, "afterSequence", 0, Number.MAX_SAFE_INTEGER);
  const pollIntervalMs = boundedInteger(
    options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS, "pollIntervalMs", 250, 10_000,
  );
  const heartbeatIntervalMs = boundedInteger(
    options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS, "heartbeatIntervalMs", 1_000, 60_000,
  );
  const maxDurationMs = boundedInteger(
    options.maxDurationMs ?? DEFAULT_MAX_DURATION_MS, "maxDurationMs", 1_000, 10 * 60_000,
  );
  if (activeStreams >= MAX_ACTIVE_STREAMS) {
    return new Response(JSON.stringify({ error: "STREAM_CAPACITY_EXCEEDED" }), {
      status: 503,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "retry-after": "5",
      },
    });
  }
  activeStreams += 1;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    activeStreams -= 1;
    options.signal.removeEventListener("abort", release);
  };
  options.signal.addEventListener("abort", release, { once: true });
  if (options.signal.aborted) release();

  let cursor = afterSequence;
  let pending: readonly MissionEventReplayItem[] = [];
  const startedAt = Date.now();
  let lastHeartbeatAt = startedAt;
  let cancelled = false;

  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      while (!cancelled) {
        if (options.signal.aborted) {
          release();
          controller.close();
          return;
        }
        const now = Date.now();
        if (now - startedAt >= maxDurationMs) {
          release();
          controller.enqueue(new TextEncoder().encode("event: reconnect\ndata: {}\n\n"));
          controller.close();
          return;
        }

        const next = pending[0];
        if (next) {
          if (!Number.isSafeInteger(next.sequence) || next.sequence <= cursor) {
            release();
            controller.error(new Error("Mission event stream received a non-monotonic sequence"));
            return;
          }
          pending = pending.slice(1);
          cursor = next.sequence;
          controller.enqueue(encodeEvent(next));
          return;
        }

        let page: MissionEventReplayPage | null;
        try {
          page = await options.readPage(cursor, MAX_PAGE_SIZE);
        } catch (error) {
          release();
          controller.error(error);
          return;
        }
        if (cancelled) return;
        if (options.signal.aborted) {
          release();
          controller.close();
          return;
        }
        if (page === null) {
          release();
          controller.enqueue(new TextEncoder().encode("event: unavailable\ndata: {}\n\n"));
          controller.close();
          return;
        }
        if (page.events.length > MAX_PAGE_SIZE) {
          release();
          controller.error(new Error("Mission event stream page exceeded its bound"));
          return;
        }
        pending = page.events;
        if (pending.length > 0) continue;

        const elapsedSinceHeartbeat = Date.now() - lastHeartbeatAt;
        if (elapsedSinceHeartbeat >= heartbeatIntervalMs) {
          lastHeartbeatAt = Date.now();
          controller.enqueue(new TextEncoder().encode(": keepalive\n\n"));
          return;
        }
        const remainingHeartbeat = heartbeatIntervalMs - elapsedSinceHeartbeat;
        if (!await waitFor(Math.min(pollIntervalMs, remainingHeartbeat), options.signal)) {
          if (!cancelled) {
            release();
            controller.close();
          }
          return;
        }
      }
      if (!cancelled) {
        release();
        controller.close();
      }
    },
    cancel() {
      cancelled = true;
      release();
    },
  });

  return new Response(body, {
    status: 200,
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "x-accel-buffering": "no",
    },
  });
}
