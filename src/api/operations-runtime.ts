import {
  createRunnerOperationsClient,
  type AuthenticatedApiSession,
} from "./runner-operations-client.ts";

type RunnerOperationsClient = ReturnType<typeof createRunnerOperationsClient>;

let configuredSession: AuthenticatedApiSession | null = null;
let configuredClient: RunnerOperationsClient | null = null;
const listeners = new Set<() => void>();

/**
 * The authenticated application shell must install its identity-SDK-backed session
 * after sign-in and clear it on sign-out. This module never stores access tokens.
 */
export function configureRunnerOperationsSession(session: AuthenticatedApiSession): void {
  configuredSession = session;
  configuredClient = createRunnerOperationsClient(session);
  for (const listener of listeners) listener();
}

export function clearRunnerOperationsSession(): void {
  configuredSession = null;
  configuredClient = null;
  for (const listener of listeners) listener();
}

export function getRunnerOperationsClient(): RunnerOperationsClient | null {
  return configuredClient;
}

export function hasRunnerOperationsSession(): boolean {
  return configuredSession !== null;
}

export function subscribeRunnerOperationsSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
