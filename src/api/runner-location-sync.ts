import type { RunnerLocationInput } from "../domain/mission/network-operations.ts";

export type CapturedRunnerLocation = Omit<RunnerLocationInput, "sequence">;

export interface RunnerLocationProvider {
  watch(onLocation: (location: CapturedRunnerLocation) => void, onError: (error: unknown) => void): () => void;
}
export interface RunnerLocationOutbox {
  /** Atomically assigns the next account-scoped sequence and persists the fix. */
  append(location: CapturedRunnerLocation): Promise<RunnerLocationInput>;
  /** Must return fixes in ascending sequence order. */
  list(limit: number): Promise<readonly RunnerLocationInput[]>;
  remove(sequence: number): Promise<void>;
  /** Used only when consent is withdrawn or the authenticated account changes. */
  clear(): Promise<void>;
}
export interface RunnerLocationSubmitter {
  submitLocation(location: RunnerLocationInput): Promise<{ readonly status: "recorded" | "stale" | "sharing_disabled" }>;
}
export interface RunnerLocationSyncOptions {
  readonly consentEnabled: boolean;
  readonly sessionReady: boolean;
  readonly minimumIntervalMs?: number;
  readonly maximumAccuracyMetres?: number;
  readonly batchSize?: number;
}
export interface RunnerLocationSyncState {
  readonly running: boolean;
  readonly pending: number;
  readonly lastError: unknown | null;
}
const DEFAULT_MINIMUM_INTERVAL_MS = 15_000;
const DEFAULT_MAXIMUM_ACCURACY_METRES = 100;
const DEFAULT_BATCH_SIZE = 25;

/** Coordinates an injected native provider and account-scoped durable outbox. */
export class RunnerLocationSync {
  private readonly provider: RunnerLocationProvider;
  private readonly outbox: RunnerLocationOutbox;
  private readonly submitter: RunnerLocationSubmitter;
  private readonly onState: ((state: RunnerLocationSyncState) => void) | undefined;
  private unsubscribe: (() => void) | null = null;
  private running = false;
  private flushing = false;
  private flushPromise: Promise<number> | null = null;
  private lastCapturedAt = Number.NEGATIVE_INFINITY;
  private captureChain: Promise<void> = Promise.resolve();
  private lastError: unknown | null = null;

  constructor(
    provider: RunnerLocationProvider,
    outbox: RunnerLocationOutbox,
    submitter: RunnerLocationSubmitter,
    onState?: (state: RunnerLocationSyncState) => void,
  ) {
    this.provider = provider;
    this.outbox = outbox;
    this.submitter = submitter;
    this.onState = onState;
  }

  async start(options: RunnerLocationSyncOptions): Promise<void> {
    if (!options.consentEnabled) { await this.revoke(); return; }
    if (!options.sessionReady) { await this.pause(); return; }
    if (this.running) return;
    const minimumIntervalMs = options.minimumIntervalMs ?? DEFAULT_MINIMUM_INTERVAL_MS;
    const maximumAccuracyMetres = options.maximumAccuracyMetres ?? DEFAULT_MAXIMUM_ACCURACY_METRES;
    const batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
    if (!Number.isSafeInteger(minimumIntervalMs) || minimumIntervalMs < 1 ||
        !Number.isFinite(maximumAccuracyMetres) || maximumAccuracyMetres <= 0 ||
        !Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 100)
      throw new Error("Invalid Runner location sync options");
    this.running = true;
    this.lastError = null;
    this.unsubscribe = this.provider.watch(
      location => {
        this.captureChain = this.captureChain.then(async () => {
          if (!this.running) return;
          const capturedAt = Date.parse(location.capturedAt);
          if (!Number.isFinite(capturedAt) ||
              !Number.isFinite(location.latitude) || location.latitude < -90 || location.latitude > 90 ||
              !Number.isFinite(location.longitude) || location.longitude < -180 || location.longitude > 180 ||
              !Number.isFinite(location.accuracyMetres) || location.accuracyMetres <= 0 ||
              location.accuracyMetres > maximumAccuracyMetres || capturedAt <= this.lastCapturedAt ||
              capturedAt - this.lastCapturedAt < minimumIntervalMs) return;
          await this.outbox.append(location);
          this.lastCapturedAt = capturedAt;
          await this.publishState();
          // Every accepted foreground fix is uploaded immediately; connectivity-restored
          // flushes remain a retry path for fixes queued during transient failures.
          void this.flush();
        }).catch(error => { this.lastError = error; void this.publishState(); });
      },
      error => { this.lastError = error; void this.publishState(); },
    );
    await this.publishState();
  }

  private async pauseInternal(awaitFlush: boolean): Promise<void> {
    this.running = false;
    this.unsubscribe?.();
    this.unsubscribe = null;
    await this.captureChain;
    if (awaitFlush) await this.flushPromise;
    await this.publishState();
  }

  private async revokeInternal(awaitFlush: boolean): Promise<void> {
    await this.pauseInternal(awaitFlush);
    await this.outbox.clear();
    this.lastCapturedAt = Number.NEGATIVE_INFINITY;
    await this.publishState();
  }

  /** Pause native capture while retaining queued fixes for a later authenticated retry. */
  async pause(): Promise<void> {
    await this.pauseInternal(true);
  }

  /** Consent withdrawal is a privacy boundary: stop capture and purge unsent coordinates. */
  async revoke(): Promise<void> {
    await this.revokeInternal(true);
  }

  /** Call on connectivity restoration and after successful authentication refresh. */
  async flush(batchSize = DEFAULT_BATCH_SIZE): Promise<number> {
    if (!this.running || this.flushing) return 0;
    if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 100)
      throw new Error("Batch size must be between 1 and 100");
    this.flushing = true;
    const activeFlush = (async () => {
      let removed = 0;
      try {
        while (this.running) {
          const batch = await this.outbox.list(batchSize);
          if (batch.length === 0) break;
          let madeProgress = false;
          for (const location of batch) {
            if (!this.running) break;
            const result = await this.submitter.submitLocation(location);
            if (result.status === "sharing_disabled") { await this.revokeInternal(false); return removed; }
            await this.outbox.remove(location.sequence);
            removed += 1;
            madeProgress = true;
            await this.publishState();
          }
          if (!madeProgress) break;
        }
        this.lastError = null;
        return removed;
      } catch (error) {
        // Network/auth failures retain the current and subsequent records for retry.
        this.lastError = error;
        await this.publishState();
        return removed;
      } finally {
        this.flushing = false;
        this.flushPromise = null;
      }
    })();
    this.flushPromise = activeFlush;
    return activeFlush;
  }

  async state(): Promise<RunnerLocationSyncState> {
    return { running: this.running, pending: (await this.outbox.list(100)).length, lastError: this.lastError };
  }
  private async publishState(): Promise<void> { this.onState?.(await this.state()); }
}
