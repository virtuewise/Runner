import type { MissionTrackingView } from "../domain/mission/network-operations-queries.ts";

export interface MissionTrackingFeedOptions {
  readonly missionId: string;
  readonly read: (missionId: string) => Promise<MissionTrackingView>;
  readonly onUpdate: (snapshot: MissionTrackingView) => void;
  readonly onError?: (error: unknown) => void;
  readonly pollIntervalMs?: number;
  readonly maxBackoffMs?: number;
  readonly requestTimeoutMs?: number;
  readonly setTimer?: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>;
  readonly clearTimer?: (timer: ReturnType<typeof setTimeout>) => void;
}

/**
 * Transport-neutral live tracking feed. Uses versioned conditional polling today;
 * a future SSE/WebSocket adapter can preserve this lifecycle and monotonicity contract.
 */
export function createMissionTrackingFeed(options: MissionTrackingFeedOptions) {
  const interval = options.pollIntervalMs ?? 5_000;
  const maxBackoff = options.maxBackoffMs ?? 60_000;
  const requestTimeout = options.requestTimeoutMs ?? 15_000;
  if (!options.missionId || options.missionId.length > 128) throw new Error("Invalid mission ID");
  if (!Number.isSafeInteger(interval) || interval < 250) throw new Error("Polling interval must be at least 250ms");
  if (!Number.isSafeInteger(maxBackoff) || maxBackoff < interval) throw new Error("Maximum backoff must be >= polling interval");
  if (!Number.isSafeInteger(requestTimeout) || requestTimeout < 250 || requestTimeout > 120_000)
    throw new Error("Request timeout must be between 250ms and 120000ms");

  const schedule = options.setTimer ?? ((callback, delay) => setTimeout(callback, delay));
  const cancel = options.clearTimer ?? (timer => clearTimeout(timer));
  let active = false;
  let online = true;
  let inFlightGeneration: number | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let generation = 0;
  let failures = 0;
  let lastVersion = -1;
  let lastEventSequence = -1;

  function clearScheduled(): void {
    if (timer !== null) cancel(timer);
    timer = null;
  }

  function nextDelay(): number {
    return Math.min(maxBackoff, interval * (2 ** Math.min(failures, 10)));
  }

  function scheduleNext(delay: number, currentGeneration: number): void {
    clearScheduled();
    if (!active || !online || currentGeneration !== generation) return;
    timer = schedule(() => {
      timer = null;
      void poll(currentGeneration);
    }, delay);
  }

  async function poll(currentGeneration: number): Promise<void> {
    if (!active || !online || currentGeneration !== generation) return;
    if (inFlightGeneration === currentGeneration) {
      scheduleNext(interval, currentGeneration);
      return;
    }
    inFlightGeneration = currentGeneration;
    let timeout: ReturnType<typeof setTimeout> | null = null;
    try {
      const snapshot = await Promise.race([
        options.read(options.missionId),
        new Promise<never>((_, reject) => {
          timeout = schedule(() => reject(new Error("MISSION_TRACKING_REQUEST_TIMEOUT")), requestTimeout);
        }),
      ]);
      if (!active || !online || currentGeneration !== generation) return;
      const eventSequence = snapshot.events.reduce((max, event) => Math.max(max, event.sequence), -1);
      if (snapshot.version > lastVersion || eventSequence > lastEventSequence) {
        lastVersion = Math.max(lastVersion, snapshot.version);
        lastEventSequence = Math.max(lastEventSequence, eventSequence);
        options.onUpdate(snapshot);
      }
      failures = 0;
    } catch (error) {
      if (active && online && currentGeneration === generation) {
        failures += 1;
        options.onError?.(error);
      }
    } finally {
      if (timeout !== null) cancel(timeout);
      if (inFlightGeneration === currentGeneration) inFlightGeneration = null;
      scheduleNext(nextDelay(), currentGeneration);
    }
  }

  return {
    start(): void {
      if (active) return;
      active = true;
      generation += 1;
      failures = 0;
      void poll(generation);
    },
    stop(): void {
      active = false;
      generation += 1;
      inFlightGeneration = null;
      clearScheduled();
    },
    refresh(): void {
      if (!active || !online) return;
      clearScheduled();
      void poll(generation);
    },
    setOnline(isOnline: boolean): void {
      if (online === isOnline) return;
      online = isOnline;
      clearScheduled();
      if (online && active) {
        failures = 0;
        void poll(generation);
      }
    },
    state(): Readonly<{ active: boolean; online: boolean; inFlight: boolean; lastVersion: number; failures: number }> {
      return { active, online, inFlight: inFlightGeneration === generation, lastVersion, failures };
    },
  };
}
