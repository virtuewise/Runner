import { configureExpoRunnerMobileSession, signOutExpoRunnerMobileSession } from "./expo-runner-session.ts";
import { resolveRunnerApiOrigin } from "./runner-api-origin.ts";
import { runnerSupabaseAuth, type RunnerAuthSession } from "./supabase-auth.ts";

export async function connectRunnerIdentity(session: RunnerAuthSession): Promise<void> {
  const baseUrl = resolveRunnerApiOrigin(process.env.EXPO_PUBLIC_RUNNER_API_URL);
  await configureExpoRunnerMobileSession({
    baseUrl,
    accountId: session.user.id,
    getAccessToken: () => runnerSupabaseAuth.getAccessToken(),
  });
}

export async function disconnectRunnerIdentity(): Promise<void> {
  try {
    await signOutExpoRunnerMobileSession();
  } finally {
    // Never leave a refresh token persisted if native/API teardown fails.
    await runnerSupabaseAuth.signOut();
  }
}
