import type {
  MissionEventReplayPage,
  MissionTrackingView,
} from "../domain/mission/network-operations-queries.ts";

export interface MissionTrackingFeedOptions {
  readonly missionId: string;
  readonly read: (missionId: string) => Promise<MissionTrackingView>;
  readonly readEvents?: (missionId: string, afterSequence: number) => Promise<MissionEventReplayPage>;
  readonly onUpdate: (snapshot: MissionTrackingView) => void;
  readonly onError?: (error: unknown) => void;
  readonly pollIntervalMs?: number;
  readonly snapshotRefreshIntervalMs?: number;
  readonly maxBackoffMs?: number;
  readonly requestTimeoutMs?: number;
  readonly now?: () => number;
  readonly setTimer?: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>;
  readonly clearTimer?: (timer: ReturnType<typeof setTimeout>) => void;
}

/**
 * Reconnect-safe tracking feed. When event replay is configured, durable mission
 * events drive prompt snapshot refreshes while a slower snapshot refresh keeps
 * consented location projections current even when no mission event is emitted.
 */
export function createMissionTrackingFeed(options: MissionTrackingFeedOptions) {
  const interval = options.pollIntervalMs ?? 5_000;
  const snapshotRefreshInterval = options.snapshotRefreshIntervalMs ?? 30_000;
  const maxBackoff = options.maxBackoffMs ?? 60_000;
  const requestTimeout = options.requestTimeoutMs ?? 15_000;
  if (!options.missionId || options.missionId.length > 128) throw new Error("Invalid mission ID");
  if (!Number.isSafeInteger(interval) || interval < 250) throw new Error("Polling interval must be at least 250ms");
  if (!Number.isSafeInteger(snapshotRefreshInterval) || snapshotRefreshInterval < interval)
    throw new Error("Snapshot refresh interval must be >= polling interval");
  if (!Number.isSafeInteger(maxBackoff) || maxBackoff < interval) throw new Error("Maximum backoff must be >= polling interval");
  if (!Number.isSafeInteger(requestTimeout) || requestTimeout < 250 || requestTimeout > 120_000)
    throw new Error("Request timeout must be between 250ms and 120000ms");

  const schedule = options.setTimer ?? ((callback, delay) => setTimeout(callback, delay));
  const cancel = options.clearTimer ?? (timer => clearTimeout(timer));
  const now = options.now ?? Date.now;
  let active = false;
  let online = true;
  let inFlightGeneration: number | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let generation = 0;
  let failures = 0;
  let lastVersion = -1;
  let lastEventSequence = -1;
  let lastSnapshotAt = Number.NEGATIVE_INFINITY;
  let requestToken = 0;

  function clearScheduled(): void {
    if (timer !== null) cancel(timer);
    timer = null;
  }

  function nextDelay(hasMoreEvents = false): number {
    if (hasMoreEvents) return 0;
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
    const currentRequestToken = ++requestToken;
    let timeout: ReturnType<typeof setTimeout> | null = null;
    let hasMoreEvents = false;
    let eventsAdvanced = false;
    let pendingReplayCursor: number | null = null;
    try {
      await Promise.race([
        (async () => {
          let shouldReadSnapshot = !options.readEvents || lastVersion < 0 ||
            now() - lastSnapshotAt >= snapshotRefreshInterval;
          if (options.readEvents && lastVersion >= 0) {
            const page = await options.readEvents(options.missionId, Math.max(0, lastEventSequence));
            if (!active || !online || currentGeneration !== generation || requestToken !== currentRequestToken) return;
            let pageCursor = lastEventSequence;
            for (const event of page.events) {
              if (!Number.isSafeInteger(event.sequence) || event.sequence <= pageCursor)
                throw new Error("MISSION_EVENT_REPLAY_SEQUENCE_INVALID");
              pageCursor = event.sequence;
            }
            if (page.events.length > 0) {
              pendingReplayCursor = pageCursor;
              eventsAdvanced = true;
              shouldReadSnapshot = true;
            }
            hasMoreEvents = page.hasMore;
          }
          if (!shouldReadSnapshot) return;
          const snapshot = await options.read(options.missionId);
          if (!active || !online || currentGeneration !== generation || requestToken !== currentRequestToken) return;
          const eventSequence = snapshot.events.reduce((max, event) => Math.max(max, event.sequence), -1);
          const initialSnapshot = lastVersion < 0;
          const snapshotIsCurrent = initialSnapshot || snapshot.version >= lastVersion;

          // A snapshot at the current version can still carry a newer location
          // expiry or synchronization timestamp, so publish it. Older snapshots
          // must never replace the displayed mission or acknowledge replay events.
          if (!snapshotIsCurrent) return;

          if (snapshot.version > lastVersion) lastVersion = snapshot.version;
          if (!options.readEvents || initialSnapshot) {
            lastEventSequence = Math.max(lastEventSequence, eventSequence);
          }
          options.onUpdate(snapshot);
          if (pendingReplayCursor !== null) lastEventSequence = pendingReplayCursor;
          lastSnapshotAt = now();
        })(),
        new Promise<never>((_, reject) => {
          timeout = schedule(() => {
            requestToken += 1;
            reject(new Error("MISSION_TRACKING_REQUEST_TIMEOUT"));
          }, requestTimeout);
        }),
      ]);
      failures = 0;
    } catch (error) {
      if (active && online && currentGeneration === generation) {
        failures += 1;
        options.onError?.(error);
      }
    } finally {
      if (timeout !== null) cancel(timeout);
      if (inFlightGeneration === currentGeneration) inFlightGeneration = null;
      scheduleNext(nextDelay(hasMoreEvents), currentGeneration);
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
    state(): Readonly<{
      active: boolean;
      online: boolean;
      inFlight: boolean;
      lastVersion: number;
      lastEventSequence: number;
      failures: number;
    }> {
      return {
        active,
        online,
        inFlight: inFlightGeneration === generation,
        lastVersion,
        lastEventSequence,
        failures,
      };
    },
  };
}
