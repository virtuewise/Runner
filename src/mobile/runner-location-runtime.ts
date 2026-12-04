import { createRunnerOperationsClient, type AuthenticatedApiSession } from "../api/runner-operations-client.ts";
import {
  RunnerLocationSync,
  type RunnerLocationOutbox,
  type RunnerLocationProvider,
  type RunnerLocationSyncState,
} from "../api/runner-location-sync.ts";

export interface RunnerLocationPermissionState {
  readonly granted: boolean;
  readonly canAskAgain: boolean;
}
export interface RunnerLocationRuntimeDependencies {
  readonly accountId: string;
  readonly session: AuthenticatedApiSession;
  readonly provider: RunnerLocationProvider;
  readonly openOutbox: (accountId: string) => Promise<RunnerLocationOutbox>;
  readonly getPermission: () => Promise<RunnerLocationPermissionState>;
  readonly requestPermission: () => Promise<RunnerLocationPermissionState>;
  readonly onState?: (state: RunnerLocationSyncState) => void;
}
export type RunnerLocationStartResult =
  | { readonly status: "started" }
  | { readonly status: "consent_required" }
  | { readonly status: "permission_required"; readonly canAskAgain: boolean };

/**
 * Binds authenticated API consent, OS permission and the capture/outbox engine into
 * one host-facing lifecycle. The host remains responsible for calling lifecycle methods.
 */
export async function createRunnerLocationRuntime(dependencies: RunnerLocationRuntimeDependencies) {
  if (!dependencies.accountId || dependencies.accountId.length > 128)
    throw new Error("Invalid authenticated Runner account ID");
  const api = createRunnerOperationsClient(dependencies.session);
  const outbox = await dependencies.openOutbox(dependencies.accountId);
  const sync = new RunnerLocationSync(
    dependencies.provider,
    outbox,
    { submitLocation: location => api.submitLocation(location) },
    dependencies.onState,
  );

  async function start(): Promise<RunnerLocationStartResult> {
    const sharing = await api.getLocationSharing();
    if (sharing.purpose !== "active_mission" || !sharing.enabled) {
      await sync.revoke();
      return { status: "consent_required" };
    }
    const permission = await dependencies.getPermission();
    if (!permission.granted) {
      await sync.pause();
      return { status: "permission_required", canAskAgain: permission.canAskAgain };
    }
    await sync.start({ consentEnabled: true, sessionReady: true });
    await sync.flush();
    return { status: "started" };
  }

  return {
    /** Checks server-backed consent and existing OS permission; never prompts implicitly. */
    start,

    /** Call only from the user's explicit enable-sharing action. */
    async enableSharing(): Promise<RunnerLocationStartResult> {
      const permission = await dependencies.requestPermission();
      if (!permission.granted)
        return { status: "permission_required", canAskAgain: permission.canAskAgain };
      const sharing = await api.setLocationSharing(true);
      if (sharing.purpose !== "active_mission" || !sharing.enabled)
        throw new Error("Server did not confirm active-mission location consent");
      await sync.start({ consentEnabled: true, sessionReady: true });
      await sync.flush();
      return { status: "started" };
    },

    /** Stop and purge locally before asking the server to revoke consent. */
    async disableSharing(): Promise<void> {
      await sync.revoke();
      const sharing = await api.setLocationSharing(false);
      if (sharing.enabled) throw new Error("Server did not confirm location consent withdrawal");
    },

    /** Temporary token/session interruption: preserve encrypted pending fixes. */
    async pauseForSessionLoss(): Promise<void> { await sync.pause(); },

    /** Pause foreground capture while the app is backgrounded; keep the outbox. */
    async pauseForAppBackground(): Promise<void> { await sync.pause(); },

    /** Call after the host has refreshed its authenticated session. */
    async resumeAfterSessionRefresh(): Promise<RunnerLocationStartResult> { return start(); },

    /** Call when network connectivity returns. */
    async onConnectivityRestored(): Promise<number> { return sync.flush(); },

    /** Call before discarding the authenticated session on sign-out/account switch. */
    async signOut(): Promise<void> {
      await sync.revoke();
      const sharing = await api.setLocationSharing(false);
      if (sharing.enabled) throw new Error("Server did not confirm location consent withdrawal");
    },

    state(): Promise<RunnerLocationSyncState> { return sync.state(); },
  };
}
