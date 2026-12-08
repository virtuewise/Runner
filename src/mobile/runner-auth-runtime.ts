import { configureExpoRunnerMobileSession, signOutExpoRunnerMobileSession } from "./expo-runner-session.ts";
import { runnerSupabaseAuth, type RunnerAuthSession } from "./supabase-auth.ts";

export async function connectRunnerIdentity(session: RunnerAuthSession): Promise<void> {
  const baseUrl = process.env.EXPO_PUBLIC_RUNNER_API_URL?.trim();
  if (!baseUrl) return;
  const parsed = new URL(baseUrl);
  if (parsed.protocol !== "https:" && parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") {
    throw new Error("RUNNER_API_REQUIRES_HTTPS");
  }
  await configureExpoRunnerMobileSession({
    baseUrl: parsed.origin,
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
