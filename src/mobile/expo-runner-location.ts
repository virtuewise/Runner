import * as Crypto from "expo-crypto";
import * as Location from "expo-location";
import * as SecureStore from "expo-secure-store";
import * as SQLite from "expo-sqlite";
import { Platform } from "react-native";
import type { AuthenticatedApiSession } from "../api/runner-operations-client.ts";
import type { RunnerLocationSyncState } from "../api/runner-location-sync.ts";
import { createRunnerLocationRuntime } from "./runner-location-runtime.ts";
import {
  ForegroundRunnerLocationProvider,
  SqliteRunnerLocationOutbox,
  requestRunnerForegroundLocationPermission,
  type ForegroundLocationSdk,
  type SqliteDatabase,
} from "./runner-location-adapters.ts";

const DATABASE_NAME = "runner-location-outbox.db";
const DATABASE_KEY_NAME = "runner.location.sqlcipher.key.v1";

async function getOrCreateDatabaseKey(): Promise<string> {
  const existing = await SecureStore.getItemAsync(DATABASE_KEY_NAME);
  if (existing) {
    if (!/^[a-f0-9]{64}$/i.test(existing)) throw new Error("Stored Runner location database key is invalid");
    return existing;
  }
  const bytes = await Crypto.getRandomBytesAsync(32);
  const key = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  await SecureStore.setItemAsync(DATABASE_KEY_NAME, key, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
  return key;
}

/** Opens SQLCipher and fails closed if the native binary does not actually include it. */
export async function openEncryptedRunnerLocationOutbox(accountId: string): Promise<SqliteRunnerLocationOutbox> {
  if (Platform.OS !== "android" && Platform.OS !== "ios")
    throw new Error("Encrypted Runner location storage is available only on native Android and iOS");
  const key = await getOrCreateDatabaseKey();
  const database = await SQLite.openDatabaseAsync(DATABASE_NAME);
  try {
    await database.execAsync(`PRAGMA key = "x'${key}'";`);
    const cipher = await database.getFirstAsync<{ cipher_version: string }>("PRAGMA cipher_version");
    if (!cipher?.cipher_version) throw new Error("SQLCipher is unavailable; refusing to store Runner coordinates in plaintext");
    return new SqliteRunnerLocationOutbox(database as unknown as SqliteDatabase, accountId);
  } catch (error) {
    await database.closeAsync();
    throw error;
  }
}

const locationSdk = Location as unknown as ForegroundLocationSdk;
export const runnerForegroundLocationProvider = new ForegroundRunnerLocationProvider(locationSdk);
export const requestRunnerLocationPermission = () => requestRunnerForegroundLocationPermission(locationSdk);

export async function getRunnerLocationPermissionStatus(): Promise<{ readonly granted: boolean; readonly canAskAgain: boolean }> {
  const permission = await Location.getForegroundPermissionsAsync();
  return { granted: permission.granted, canAskAgain: permission.canAskAgain };
}

/** One-call native composition root for the authenticated mobile host. */
export function createExpoRunnerLocationRuntime(input: {
  readonly accountId: string;
  readonly session: AuthenticatedApiSession;
  readonly onState?: (state: RunnerLocationSyncState) => void;
}) {
  return createRunnerLocationRuntime({
    ...input,
    provider: runnerForegroundLocationProvider,
    openOutbox: openEncryptedRunnerLocationOutbox,
    getPermission: getRunnerLocationPermissionStatus,
    requestPermission: requestRunnerLocationPermission,
  });
}
