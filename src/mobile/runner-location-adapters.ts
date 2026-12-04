import type { CapturedRunnerLocation, RunnerLocationOutbox, RunnerLocationProvider } from "../api/runner-location-sync.ts";
import type { RunnerLocationInput } from "../domain/mission/network-operations.ts";

export interface ForegroundLocationFix {
  readonly coords: {
    readonly latitude: number;
    readonly longitude: number;
    readonly accuracy: number | null;
    readonly heading: number | null;
    readonly speed: number | null;
  };
  readonly timestamp: number;
}
export interface ForegroundLocationSubscription { remove(): void; }
export interface ForegroundLocationSdk {
  getForegroundPermissionsAsync(): Promise<{ readonly granted: boolean }>;
  watchPositionAsync(
    options: { readonly accuracy: number; readonly timeInterval: number; readonly distanceInterval: number; readonly mayShowUserSettingsDialog: boolean },
    callback: (fix: ForegroundLocationFix) => void,
    errorCallback?: (reason: string) => void,
  ): Promise<ForegroundLocationSubscription>;
  requestForegroundPermissionsAsync(): Promise<{ readonly granted: boolean; readonly canAskAgain: boolean }>;
}

export async function requestRunnerForegroundLocationPermission(
  sdk: ForegroundLocationSdk,
): Promise<{ readonly granted: boolean; readonly canAskAgain: boolean }> {
  return sdk.requestForegroundPermissionsAsync();
}

/** Foreground-only adapter. Background capture is deliberately not enabled by this increment. */
export class ForegroundRunnerLocationProvider implements RunnerLocationProvider {
  private readonly sdk: ForegroundLocationSdk;
  constructor(sdk: ForegroundLocationSdk) { this.sdk = sdk; }

  watch(onLocation: (location: CapturedRunnerLocation) => void, onError: (error: unknown) => void): () => void {
    let stopped = false;
    let subscription: ForegroundLocationSubscription | null = null;
    void this.sdk.getForegroundPermissionsAsync().then(async permission => {
      if (stopped) return;
      if (!permission.granted) throw new Error("Foreground location permission has not been granted");
      const next = await this.sdk.watchPositionAsync(
        { accuracy: 3, timeInterval: 15_000, distanceInterval: 25, mayShowUserSettingsDialog: false },
        fix => {
          if (stopped) return;
          const accuracy = fix.coords.accuracy;
          if (!Number.isFinite(fix.timestamp) || !Number.isFinite(fix.coords.latitude) ||
              !Number.isFinite(fix.coords.longitude) || accuracy === null ||
              !Number.isFinite(accuracy) || accuracy <= 0) return;
          const captured: CapturedRunnerLocation = {
            latitude: fix.coords.latitude,
            longitude: fix.coords.longitude,
            accuracyMetres: accuracy,
            capturedAt: new Date(fix.timestamp).toISOString(),
            ...(fix.coords.heading !== null && Number.isFinite(fix.coords.heading) && fix.coords.heading >= 0 && fix.coords.heading < 360
              ? { headingDegrees: fix.coords.heading } : {}),
            ...(fix.coords.speed !== null && Number.isFinite(fix.coords.speed) && fix.coords.speed >= 0
              ? { speedMetresPerSecond: fix.coords.speed } : {}),
          };
          onLocation(captured);
        },
        reason => onError(new Error(reason)),
      );
      if (stopped) next.remove();
      else subscription = next;
    }).catch(error => { if (!stopped) onError(error); });
    return () => { stopped = true; subscription?.remove(); subscription = null; };
  }
}

export interface SqliteExecutor {
  runAsync(sql: string, ...params: (string | number | null)[]): Promise<unknown>;
  getFirstAsync<T>(sql: string, ...params: (string | number | null)[]): Promise<T | null>;
  getAllAsync<T>(sql: string, ...params: (string | number | null)[]): Promise<T[]>;
}
export interface SqliteDatabase extends SqliteExecutor {
  execAsync(sql: string): Promise<void>;
  withExclusiveTransactionAsync(task: (transaction: SqliteExecutor) => Promise<void>): Promise<void>;
}
interface StoredLocationRow { readonly sequence: number; readonly payload_json: string; }

function parseLocation(payload: string): RunnerLocationInput {
  const value: unknown = JSON.parse(payload);
  if (typeof value !== "object" || value === null) throw new Error("Corrupt Runner location outbox record");
  const record = value as RunnerLocationInput;
  if (!Number.isSafeInteger(record.sequence) || record.sequence < 1 ||
      !Number.isFinite(record.latitude) || !Number.isFinite(record.longitude) ||
      !Number.isFinite(record.accuracyMetres) || typeof record.capturedAt !== "string")
    throw new Error("Corrupt Runner location outbox record");
  return record;
}

/**
 * SQLite-backed outbox. The caller must open the database with SQLCipher enabled and a
 * key held in the OS secure store. Account changes purge pending coordinates before use.
 */
export class SqliteRunnerLocationOutbox implements RunnerLocationOutbox {
  private initialized: Promise<void> | null = null;
  private readonly database: SqliteDatabase;
  private readonly accountId: string;
  constructor(database: SqliteDatabase, accountId: string) {
    if (!accountId || accountId.length > 128) throw new Error("Invalid authenticated Runner account ID");
    this.database = database;
    this.accountId = accountId;
  }

  private async assertActiveAccount(transaction: SqliteExecutor): Promise<void> {
    const active = await transaction.getFirstAsync<{ account_id: string }>(
      "SELECT account_id FROM runner_location_active_account WHERE singleton = 1",
    );
    if (active?.account_id !== this.accountId)
      throw new Error("Runner location outbox belongs to a different authenticated account; reopen it");
  }

  private async initialize(): Promise<void> {
    if (this.initialized) return this.initialized;
    this.initialized = (async () => {
      await this.database.execAsync(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS runner_location_active_account (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
          account_id TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS runner_location_counters (
          account_id TEXT PRIMARY KEY NOT NULL,
          last_sequence INTEGER NOT NULL CHECK (last_sequence >= 0)
        );
        CREATE TABLE IF NOT EXISTS runner_location_outbox (
          account_id TEXT NOT NULL,
          sequence INTEGER NOT NULL CHECK (sequence >= 1),
          payload_json TEXT NOT NULL,
          PRIMARY KEY (account_id, sequence)
        );
      `);
      await this.database.withExclusiveTransactionAsync(async transaction => {
        const active = await transaction.getFirstAsync<{ account_id: string }>(
          "SELECT account_id FROM runner_location_active_account WHERE singleton = 1",
        );
        if (active?.account_id !== this.accountId) {
          await transaction.runAsync("DELETE FROM runner_location_outbox");
          await transaction.runAsync(
            "INSERT INTO runner_location_active_account (singleton, account_id) VALUES (1, ?) ON CONFLICT(singleton) DO UPDATE SET account_id = excluded.account_id",
            this.accountId,
          );
        }
        await transaction.runAsync(
          "INSERT INTO runner_location_counters (account_id, last_sequence) VALUES (?, 0) ON CONFLICT(account_id) DO NOTHING",
          this.accountId,
        );
      });
    })().catch(error => { this.initialized = null; throw error; });
    return this.initialized;
  }

  async append(location: CapturedRunnerLocation): Promise<RunnerLocationInput> {
    await this.initialize();
    let inserted: RunnerLocationInput | null = null;
    await this.database.withExclusiveTransactionAsync(async transaction => {
      await this.assertActiveAccount(transaction);
      const pending = await transaction.getFirstAsync<{ count: number }>(
        "SELECT COUNT(*) AS count FROM runner_location_outbox WHERE account_id = ?", this.accountId,
      );
      if ((pending?.count ?? 0) >= 1000) throw new Error("Runner location outbox is full; sync pending fixes before capturing more");
      const counter = await transaction.getFirstAsync<{ last_sequence: number }>(
        "SELECT last_sequence FROM runner_location_counters WHERE account_id = ?", this.accountId,
      );
      if (!counter) throw new Error("Runner location sequence counter is unavailable");
      const sequence = counter.last_sequence + 1;
      if (!Number.isSafeInteger(sequence)) throw new Error("Runner location sequence exhausted");
      inserted = { ...location, sequence };
      await transaction.runAsync(
        "INSERT INTO runner_location_outbox (account_id, sequence, payload_json) VALUES (?, ?, ?)",
        this.accountId, sequence, JSON.stringify(inserted),
      );
      await transaction.runAsync(
        "UPDATE runner_location_counters SET last_sequence = ? WHERE account_id = ?",
        sequence, this.accountId,
      );
    });
    if (!inserted) throw new Error("Runner location was not persisted");
    return inserted;
  }

  async list(limit: number): Promise<readonly RunnerLocationInput[]> {
    await this.initialize();
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error("Outbox limit must be between 1 and 100");
    await this.assertActiveAccount(this.database);
    const rows = await this.database.getAllAsync<StoredLocationRow>(
      "SELECT sequence, payload_json FROM runner_location_outbox WHERE account_id = ? ORDER BY sequence ASC LIMIT ?",
      this.accountId, limit,
    );
    return rows.map(row => {
      const location = parseLocation(row.payload_json);
      if (location.sequence !== row.sequence) throw new Error("Runner location outbox sequence mismatch");
      return location;
    });
  }

  async remove(sequence: number): Promise<void> {
    await this.initialize();
    if (!Number.isSafeInteger(sequence) || sequence < 1) throw new Error("Invalid Runner location sequence");
    await this.assertActiveAccount(this.database);
    await this.database.runAsync(
      "DELETE FROM runner_location_outbox WHERE account_id = ? AND sequence = ?", this.accountId, sequence,
    );
  }

  async clear(): Promise<void> {
    await this.initialize();
    await this.assertActiveAccount(this.database);
    await this.database.runAsync("DELETE FROM runner_location_outbox WHERE account_id = ?", this.accountId);
  }
}
