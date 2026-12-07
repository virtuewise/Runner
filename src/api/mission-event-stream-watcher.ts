import { createMissionSseDecoder } from "./mission-event-sse.ts";

export interface MissionEventStreamWatcherOptions {
  readonly open: (afterSequence: number, signal: AbortSignal) => Promise<{
    readonly chunks: AsyncIterable<string>;
  }>;
  readonly acknowledgedSequence: () => number;
  readonly onEvent: (sequence: number) => void;
  readonly onError?: (error: unknown) => void;
  readonly initialBackoffMs?: number;
  readonly maxBackoffMs?: number;
}

function retryDelay(error: unknown, failures: number, initial: number, maximum: number): number {
  if (error && typeof error === "object" && "retryAfterSeconds" in error) {
    const seconds = (error as { retryAfterSeconds?: unknown }).retryAfterSeconds;
    if (typeof seconds === "number" && Number.isSafeInteger(seconds) && seconds >= 0)
      return Math.min(maximum, Math.max(initial, seconds * 1_000));
  }
  return Math.min(maximum, initial * (2 ** Math.min(failures, 10)));
}

function wait(delay: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise(resolve => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, delay);
    signal.addEventListener("abort", finish, { once: true });
  });
}

/**
 * A bounded-lifecycle SSE wake-up channel. Event frames are hints only:
 * durable replay + tracking snapshots remain responsible for validation and
 * cursor acknowledgement. Reconnects always start from the acknowledged cursor.
 */
export function createMissionEventStreamWatcher(options: MissionEventStreamWatcherOptions) {
  const initialBackoff = options.initialBackoffMs ?? 1_000;
  const maxBackoff = options.maxBackoffMs ?? 30_000;
  if (!Number.isSafeInteger(initialBackoff) || initialBackoff < 100)
    throw new Error("Initial stream backoff must be at least 100ms");
  if (!Number.isSafeInteger(maxBackoff) || maxBackoff < initialBackoff || maxBackoff > 120_000)
    throw new Error("Maximum stream backoff must be between the initial delay and 120000ms");

  let active = false;
  let online = true;
  let generation = 0;
  let controller: AbortController | null = null;

  async function run(currentGeneration: number): Promise<void> {
    let failures = 0;
    while (active && online && currentGeneration === generation) {
      const abort = new AbortController();
      controller = abort;
      let reconnectRequested = false;
      try {
        const cursor = options.acknowledgedSequence();
        if (!Number.isSafeInteger(cursor) || cursor < 0)
          throw new Error("MISSION_EVENT_STREAM_CURSOR_INVALID");
        const response = await options.open(cursor, abort.signal);
        const decoder = createMissionSseDecoder({
          onFrame(frame) {
            if (frame.event === "reconnect") {
              reconnectRequested = true;
              return;
            }
            if (frame.event !== "mission") return;
            let payload: unknown;
            try { payload = JSON.parse(frame.data); }
            catch { throw new Error("MISSION_EVENT_STREAM_PAYLOAD_INVALID"); }
            if (!payload || typeof payload !== "object" || !("sequence" in payload))
              throw new Error("MISSION_EVENT_STREAM_PAYLOAD_INVALID");
            const sequence = (payload as { sequence: unknown }).sequence;
            if (!Number.isSafeInteger(sequence) || typeof sequence !== "number" ||
                sequence <= options.acknowledgedSequence() || frame.id !== String(sequence))
              throw new Error("MISSION_EVENT_STREAM_SEQUENCE_INVALID");
            options.onEvent(sequence);
          },
        });
        for await (const chunk of response.chunks) {
          if (abort.signal.aborted || !active || !online || currentGeneration !== generation) break;
          decoder.push(chunk);
          if (abort.signal.aborted || reconnectRequested || !active || !online || currentGeneration !== generation) break;
        }
        decoder.finish();
        if (!active || !online || currentGeneration !== generation) break;
        throw new Error(reconnectRequested ? "MISSION_EVENT_STREAM_RECONNECT" : "MISSION_EVENT_STREAM_ENDED");
      } catch (error) {
        if (!active || !online || currentGeneration !== generation) break;
        failures += 1;
        options.onError?.(error);
        await wait(retryDelay(error, failures - 1, initialBackoff, maxBackoff), abort.signal);
      } finally {
        if (controller === abort) controller = null;
      }
    }
  }

  function stopConnection(): void {
    controller?.abort();
    controller = null;
  }

  return {
    start(): void {
      if (active) return;
      active = true;
      generation += 1;
      if (online) void run(generation);
    },
    stop(): void {
      active = false;
      generation += 1;
      stopConnection();
    },
    setOnline(value: boolean): void {
      if (online === value) return;
      online = value;
      stopConnection();
      if (online && active) {
        generation += 1;
        void run(generation);
      }
    },
    state(): Readonly<{ active: boolean; online: boolean; connected: boolean }> {
      return { active, online, connected: controller !== null };
    },
  };
}
