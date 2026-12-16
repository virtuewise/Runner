import { Platform } from "react-native";
import Constants from "expo-constants";
import * as Crypto from "expo-crypto";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import type { createRunnerOperationsClient } from "../api/runner-operations-client.ts";

type OperationsClient = ReturnType<typeof createRunnerOperationsClient>;

const DEVICE_ID_KEY = "runner.push.deviceId";
const ALERT_CHANNEL_ID = "runner-alerts";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type RunnerPushRegistrationStatus =
  | "registered"
  | "denied"
  | "unconfigured"
  | "unsupported"
  | "unavailable";

export interface RunnerPushRegistrationResult {
  readonly status: RunnerPushRegistrationStatus;
  readonly deviceId?: string;
}

/** The Expo project ID is public configuration; push tokens cannot be issued without it. */
export function expoProjectId(config: unknown = Constants.expoConfig): string | null {
  if (!config || typeof config !== "object") return null;
  const extra = (config as { extra?: unknown }).extra;
  if (!extra || typeof extra !== "object") return null;
  const eas = (extra as { eas?: unknown }).eas;
  if (!eas || typeof eas !== "object") return null;
  const projectId = (eas as { projectId?: unknown }).projectId;
  return typeof projectId === "string" && UUID.test(projectId) ? projectId.toLowerCase() : null;
}

export async function getOrCreatePushDeviceId(): Promise<string> {
  const existing = await SecureStore.getItemAsync(DEVICE_ID_KEY);
  if (existing && /^[A-Za-z0-9._:-]{8,128}$/.test(existing)) return existing;
  const deviceId = Crypto.randomUUID();
  await SecureStore.setItemAsync(DEVICE_ID_KEY, deviceId, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
  return deviceId;
}

export async function clearPushDeviceId(): Promise<void> {
  await SecureStore.deleteItemAsync(DEVICE_ID_KEY).catch(() => undefined);
}

/** Keeps foreground alerts visible only when the OS shows them; no sound or badge claims. */
export function configureRunnerForegroundNotifications(): void {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
}

export type RunnerPushPermission = "granted" | "undetermined" | "blocked" | "unsupported";

/** Reads the current OS permission without prompting. */
export async function getRunnerPushPermission(): Promise<RunnerPushPermission> {
  if (Platform.OS !== "android" && Platform.OS !== "ios") return "unsupported";
  const permission = await Notifications.getPermissionsAsync();
  if (permission.granted) return "granted";
  if (permission.status === "denied") return "blocked";
  return "undetermined";
}

/**
 * Requests OS notification permission after an explicit user action, obtains the
 * Expo push token and registers the device with the authenticated API. Never
 * registers without permission, a project ID or an authenticated session.
 */
export async function registerRunnerPushDevice(
  client: OperationsClient,
  options: {
    readonly requestPermission?: () => Promise<Notifications.NotificationPermissionsStatus>;
    /** False during automatic re-registration so the OS prompt only follows an explicit user action. */
    readonly prompt?: boolean;
  } = {},
): Promise<RunnerPushRegistrationResult> {
  if (Platform.OS !== "android" && Platform.OS !== "ios") return { status: "unsupported" };
  const projectId = expoProjectId();
  if (!projectId) return { status: "unconfigured" };

  let permission = await Notifications.getPermissionsAsync();
  if (permission.status !== "granted") {
    if (options.prompt === false) return { status: "denied" };
    permission = options.requestPermission
      ? await options.requestPermission()
      : await Notifications.requestPermissionsAsync();
  }
  if (permission.status !== "granted") return { status: "denied" };

  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync(ALERT_CHANNEL_ID, {
      name: "Runner alerts",
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 150, 250],
      lightColor: "#435027",
    });
  }

  let token: string;
  try {
    const result = await Notifications.getExpoPushTokenAsync({ projectId });
    token = result.data;
  } catch {
    return { status: "unavailable" };
  }

  const deviceId = await getOrCreatePushDeviceId();
  try {
    await client.registerPushDevice({ deviceId, token, platform: Platform.OS });
  } catch {
    return { status: "unavailable", deviceId };
  }
  return { status: "registered", deviceId };
}

/**
 * Revokes the stored device binding while the session is still valid. Called
 * before identity teardown so a signed-out device stops receiving alerts.
 */
export async function revokeRunnerPushDeviceOnSignOut(client: OperationsClient): Promise<void> {
  const deviceId = await SecureStore.getItemAsync(DEVICE_ID_KEY).catch(() => null);
  if (!deviceId || !/^[A-Za-z0-9._:-]{8,128}$/.test(deviceId)) return;
  await client.revokePushDevice(deviceId);
}
