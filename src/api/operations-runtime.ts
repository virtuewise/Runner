import {
  createRunnerOperationsClient,
  type AuthenticatedApiSession,
} from "./runner-operations-client.ts";

type RunnerOperationsClient = ReturnType<typeof createRunnerOperationsClient>;
type NativeLocationRuntime = Awaited<ReturnType<typeof import("../mobile/expo-runner-location.ts")["createExpoRunnerLocationRuntime"]>>;

let configuredSession: AuthenticatedApiSession | null = null;
let configuredClient: RunnerOperationsClient | null = null;
let locationRuntime: NativeLocationRuntime | null = null;
let runtimeGeneration = 0;
const listeners = new Set<() => void>();

function publish(): void {
  for (const listener of listeners) listener();
}

/**
 * Installs the identity-SDK-backed session for API-only hosts. This does not
 * enable device capture; native hosts should use configureRunnerMobileSession.
 */
export function configureRunnerOperationsSession(session: AuthenticatedApiSession): void {
  configuredSession = session;
  configuredClient = createRunnerOperationsClient(session);
  publish();
}

/**
 * Installs a verified account/session pair and creates the native foreground
 * location runtime. accountId must come from the authenticated identity provider,
 * never from a profile form, route parameter or device-local preference.
 */
export async function configureRunnerMobileSession(
  session: AuthenticatedApiSession,
  accountId: string,
): Promise<void> {
  if (!accountId || accountId.length > 128) throw new Error("Invalid authenticated Runner account ID");
  const generation = ++runtimeGeneration;
  const previous = locationRuntime;
  locationRuntime = null;
  if (previous) await previous.signOut();
  if (generation !== runtimeGeneration) return;
  configureRunnerOperationsSession(session);

  const { createExpoRunnerLocationRuntime } = await import("../mobile/expo-runner-location.ts");
  const next = await createExpoRunnerLocationRuntime({ accountId, session });
  if (generation !== runtimeGeneration) {
    await next.signOut();
    return;
  }
  locationRuntime = next;
  await next.start();
  publish();
}

/** Revoke local queued coordinates and server consent before clearing identity. */
export async function signOutRunnerOperationsSession(): Promise<void> {
  const generation = ++runtimeGeneration;
  const active = locationRuntime;
  locationRuntime = null;
  if (active) await active.signOut();
  if (configuredClient) {
    try {
      const { revokeRunnerPushDeviceOnSignOut } = await import("../mobile/runner-push-registration.ts");
      await revokeRunnerPushDeviceOnSignOut(configuredClient);
    } catch {
      // Sign-out must proceed even when the device binding cannot be revoked.
    }
  }
  if (generation !== runtimeGeneration) return;
  clearRunnerOperationsSession();
}

/** Clears the API session for non-mobile hosts or after signOut has completed. */
export function clearRunnerOperationsSession(): void {
  ++runtimeGeneration;
  configuredSession = null;
  configuredClient = null;
  locationRuntime = null;
  publish();
}

export function getRunnerOperationsClient(): RunnerOperationsClient | null {
  return configuredClient;
}

export function getRunnerLocationRuntime(): NativeLocationRuntime | null {
  return locationRuntime;
}

export async function resumeRunnerLocationRuntime(): Promise<void> {
  if (locationRuntime) await locationRuntime.resumeAfterSessionRefresh();
}

export async function pauseRunnerLocationRuntimeForAppBackground(): Promise<void> {
  if (locationRuntime) await locationRuntime.pauseForAppBackground();
}

/** Call from the host's connectivity-restored event (e.g. Network/NetInfo). */
export async function notifyRunnerConnectivityRestored(): Promise<number> {
  return locationRuntime ? locationRuntime.onConnectivityRestored() : 0;
}

export function hasRunnerOperationsSession(): boolean {
  return configuredSession !== null;
}

export function subscribeRunnerOperationsSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
