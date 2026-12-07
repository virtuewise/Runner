import { configureRunnerMobileSession, signOutRunnerOperationsSession } from "../api/operations-runtime.ts";
import { createExpoApiSession } from "./expo-api-session.ts";
import type { ApiSessionOptions } from "../api/api-session.ts";

export interface ExpoRunnerMobileSessionOptions {
  /** API origin supplied by the host's environment configuration. */
  readonly baseUrl: string;
  /** Stable account subject from the verified identity-provider session. */
  readonly accountId: string;
  /** Fetches a fresh access token; token storage and refresh remain with the identity SDK. */
  readonly getAccessToken: () => Promise<string | null>;
}

/**
 * Installs the authenticated Expo streaming session and native Runner runtime.
 * Call only after the identity provider has verified the user. Never pass an
 * account ID from a route, profile form or device-local preference.
 */
export async function configureExpoRunnerMobileSession(
  options: ExpoRunnerMobileSessionOptions,
): Promise<void> {
  const session = createExpoApiSession({
    baseUrl: options.baseUrl,
    getAccessToken: options.getAccessToken,
  } satisfies Omit<ApiSessionOptions, "openEventStream">);
  await configureRunnerMobileSession(session, options.accountId);
}

/** Stops native capture, revokes queued location state and clears the API session. */
export async function signOutExpoRunnerMobileSession(): Promise<void> {
  await signOutRunnerOperationsSession();
}
