import * as SecureStore from "expo-secure-store";
import { shouldClearSupabaseRefreshToken } from "./supabase-auth-policy.ts";
import { parseRunnerRole, type RunnerRole } from "./runner-role.ts";

const REFRESH_TOKEN_KEY = "runner.supabase.refresh-token.v1";
const REFRESH_EARLY_SECONDS = 60;
const REQUEST_TIMEOUT_MS = 12_000;

export interface RunnerAuthUser {
  readonly id: string;
  readonly email?: string;
  readonly runnerRole?: RunnerRole;
}

export interface RunnerAuthSession {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresAt: number;
  readonly user: RunnerAuthUser;
}

export type RunnerAuthState =
  | { readonly status: "initializing" }
  | { readonly status: "signed_out" }
  | { readonly status: "signed_in"; readonly user: RunnerAuthUser }
  | { readonly status: "error"; readonly message: string };

class SupabaseAuthRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "SupabaseAuthRequestError";
  }
}

interface SupabaseTokenResponse {
  readonly access_token?: unknown;
  readonly refresh_token?: unknown;
  readonly expires_in?: unknown;
  readonly user?: unknown;
  readonly error?: unknown;
  readonly msg?: unknown;
  readonly error_description?: unknown;
}

function configuration(): { url: string; key: string } {
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !key) throw new Error("SUPABASE_AUTH_NOT_CONFIGURED");
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" && parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") {
    throw new Error("SUPABASE_AUTH_REQUIRES_HTTPS");
  }
  return { url: parsed.origin, key };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseUser(value: unknown): RunnerAuthUser {
  if (!isRecord(value) || typeof value.id !== "string" || value.id.length < 1) {
    throw new Error("SUPABASE_AUTH_INVALID_USER");
  }
  const runnerRole = parseRunnerRole(value.app_metadata);
  return {
    id: value.id,
    ...(typeof value.email === "string" ? { email: value.email } : {}),
    ...(runnerRole ? { runnerRole } : {}),
  };
}

function errorMessage(payload: SupabaseTokenResponse, status: number): string {
  const candidate = payload.error_description ?? payload.msg ?? payload.error ?? (payload as SupabaseTokenResponse & { message?: unknown }).message;
  if (typeof candidate === "string" && candidate.length > 0) return candidate.slice(0, 240);
  return `SUPABASE_AUTH_REQUEST_FAILED_${status}`;
}

export class RunnerSupabaseAuth {
  private session: RunnerAuthSession | null = null;
  private state: RunnerAuthState = { status: "initializing" };
  private refreshInFlight: Promise<RunnerAuthSession | null> | null = null;
  private readonly listeners = new Set<(state: RunnerAuthState) => void>();

  getState(): RunnerAuthState {
    return this.state;
  }

  subscribe(listener: (state: RunnerAuthState) => void): () => void {
    this.listeners.add(listener);
    try {
      listener(this.state);
    } catch {
      // A subscriber's initial render must not break subscription setup.
    }
    return () => this.listeners.delete(listener);
  }

  private publish(state: RunnerAuthState): void {
    this.state = state;
    // A UI observer must never interrupt authentication state transitions.
    // Notify every subscriber even if one consumer has a rendering/lifecycle bug.
    for (const listener of this.listeners) {
      try {
        listener(state);
      } catch {
        // Subscriber failures are isolated from the identity/session boundary.
      }
    }
  }

  private async request(path: string, body: Readonly<Record<string, unknown>>): Promise<SupabaseTokenResponse> {
    const { url, key } = configuration();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(`${url}/auth/v1/${path}`, {
        method: "POST",
        headers: {
          apikey: key,
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const payload: unknown = await response.json().catch(() => ({}));
      if (!isRecord(payload)) throw new Error("SUPABASE_AUTH_INVALID_RESPONSE");
      if (!response.ok) throw new SupabaseAuthRequestError(errorMessage(payload as SupabaseTokenResponse, response.status), response.status);
      return payload as SupabaseTokenResponse;
    } finally {
      clearTimeout(timeout);
    }
  }

  private async accept(payload: SupabaseTokenResponse): Promise<RunnerAuthSession> {
    if (typeof payload.access_token !== "string" ||
        typeof payload.refresh_token !== "string" ||
        typeof payload.expires_in !== "number" || !Number.isFinite(payload.expires_in)) {
      throw new Error("SUPABASE_AUTH_SESSION_NOT_ISSUED");
    }
    const user = parseUser(payload.user);
    const session: RunnerAuthSession = {
      accessToken: payload.access_token,
      refreshToken: payload.refresh_token,
      expiresAt: Math.floor(Date.now() / 1000) + payload.expires_in,
      user,
    };
    await SecureStore.setItemAsync(REFRESH_TOKEN_KEY, session.refreshToken, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
    this.session = session;
    this.publish({ status: "signed_in", user });
    return session;
  }

  async signIn(email: string, password: string): Promise<RunnerAuthSession> {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !password) throw new Error("EMAIL_AND_PASSWORD_REQUIRED");
    const payload = await this.request("token?grant_type=password", {
      email: normalizedEmail,
      password,
    });
    return await this.accept(payload);
  }

  async signUp(
    email: string,
    password: string,
    displayName: string,
    options: { readonly phone?: string; readonly agenda?: "runner" | "requester" | "dispatcher" | "trust_operator" } = {},
  ): Promise<RunnerAuthSession | null> {
    const normalizedEmail = email.trim().toLowerCase();
    const name = displayName.trim();
    if (!normalizedEmail || !password || password.length < 8 || name.length < 1 || name.length > 80) {
      throw new Error("CHECK_EMAIL_PASSWORD_AND_DISPLAY_NAME");
    }
    const phone = options.phone?.trim() ?? "";
    if (phone && (phone.length < 7 || phone.length > 32)) throw new Error("PROFILE_PHONE_INVALID");
    const payload = await this.request("signup", {
      email: normalizedEmail,
      password,
      data: {
        full_name: name,
        ...(phone ? { phone } : {}),
        ...(options.agenda ? { runner_agenda: options.agenda } : {}),
      },
    });
    if (typeof payload.access_token !== "string") return null;
    return await this.accept(payload);
  }

  async restore(): Promise<RunnerAuthSession | null> {
    try {
      const refreshToken = await SecureStore.getItemAsync(REFRESH_TOKEN_KEY);
      if (!refreshToken) {
        this.session = null;
        this.publish({ status: "signed_out" });
        return null;
      }
      return await this.refresh(refreshToken);
    } catch (cause) {
      // SecureStore read failures and transient startup errors are not proof
      // that the refresh token is invalid. Preserve it so a later launch or
      // authenticated request can retry. Only refresh() clears credentials
      // after a terminal Supabase authentication response.
      this.publish({
        status: "error",
        message: cause instanceof Error ? cause.message : "SUPABASE_SESSION_RESTORE_FAILED",
      });
      return null;
    }
  }

  private async refresh(refreshToken: string): Promise<RunnerAuthSession | null> {
    if (this.refreshInFlight) return await this.refreshInFlight;
    this.refreshInFlight = (async () => {
      try {
        return await this.accept(await this.request("token?grant_type=refresh_token", {
          refresh_token: refreshToken,
        }));
      } catch (cause) {
        // Supabase invalidates a rotated refresh token only on a successful
        // refresh. Network/server failures must never erase a valid stored token.
        const terminalAuthFailure = cause instanceof SupabaseAuthRequestError &&
          shouldClearSupabaseRefreshToken(cause.status);
        if (terminalAuthFailure) {
          await this.clearLocalSession();
        } else {
          this.publish({
            status: "error",
            message: cause instanceof Error ? cause.message : "SUPABASE_SESSION_REFRESH_FAILED",
          });
        }
        return null;
      } finally {
        this.refreshInFlight = null;
      }
    })();
    return await this.refreshInFlight;
  }

  async getAccessToken(): Promise<string | null> {
    if (!this.session) {
      // A cold-start refresh may fail during a temporary outage. Keep the
      // refresh token and retry on the next authenticated API request.
      const storedRefreshToken = await SecureStore.getItemAsync(REFRESH_TOKEN_KEY);
      if (!storedRefreshToken) return null;
      const restored = await this.refresh(storedRefreshToken);
      return restored?.accessToken ?? null;
    }
    const now = Math.floor(Date.now() / 1000);
    if (this.session.expiresAt > now + REFRESH_EARLY_SECONDS) return this.session.accessToken;
    const refreshed = await this.refresh(this.session.refreshToken);
    return refreshed?.accessToken ?? null;
  }

  private async fetchWithTimeout(input: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      return await fetch(input, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timeout);
    }
  }

  async requestPasswordRecovery(email: string, redirectTo: string): Promise<void> {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) throw new Error("EMAIL_REQUIRED");
    const redirect = new URL(redirectTo);
    if (redirect.protocol !== "runner:" || redirect.hostname !== "auth" || redirect.pathname !== "/callback") {
      throw new Error("SUPABASE_RECOVERY_REDIRECT_NOT_ALLOWED");
    }
    await this.request(`recover?redirect_to=${encodeURIComponent(redirect.toString())}`, { email: normalizedEmail });
  }

  async completePasswordRecovery(callbackUrl: string): Promise<RunnerAuthSession> {
    const callback = new URL(callbackUrl);
    if (callback.protocol !== "runner:" || callback.hostname !== "auth" || callback.pathname !== "/callback") {
      throw new Error("SUPABASE_RECOVERY_REDIRECT_INVALID");
    }
    const fragment = new URLSearchParams(callback.hash.replace(/^#/, ""));
    const params = fragment.has("access_token") ? fragment : callback.searchParams;
    const errorCode = params.get("error_code");
    if (errorCode) throw new Error(params.get("error_description") ?? errorCode);
    if (params.get("type") !== "recovery") throw new Error("SUPABASE_RECOVERY_LINK_INVALID");
    const accessToken = params.get("access_token");
    const refreshToken = params.get("refresh_token");
    const expiresIn = Number(params.get("expires_in"));
    if (!accessToken || !refreshToken || !Number.isFinite(expiresIn) || expiresIn <= 0) {
      throw new Error("SUPABASE_RECOVERY_SESSION_INVALID");
    }

    const { url, key } = configuration();
    const response = await this.fetchWithTimeout(`${url}/auth/v1/user`, {
      method: "GET",
      headers: { apikey: key, authorization: `Bearer ${accessToken}`, accept: "application/json" },
    });
    const user: unknown = await response.json().catch(() => null);
    if (!response.ok || !isRecord(user)) {
      throw new SupabaseAuthRequestError(
        isRecord(user) ? errorMessage(user as SupabaseTokenResponse, response.status) : "SUPABASE_RECOVERY_SESSION_INVALID",
        response.status,
      );
    }
    return await this.accept({
      access_token: accessToken,
      refresh_token: refreshToken,
      expires_in: expiresIn,
      user,
    });
  }

  async updatePassword(password: string): Promise<void> {
    if (password.length < 8 || password.length > 128) {
      throw new Error("PASSWORD_MUST_BE_8_TO_128_CHARACTERS");
    }
    const accessToken = await this.getAccessToken();
    if (!accessToken) throw new Error("SUPABASE_RECOVERY_SESSION_EXPIRED");
    const { url, key } = configuration();
    const response = await this.fetchWithTimeout(`${url}/auth/v1/user`, {
      method: "PUT",
      headers: {
        apikey: key,
        authorization: `Bearer ${accessToken}`,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({ password }),
    });
    if (!response.ok) {
      const payload: unknown = await response.json().catch(() => ({}));
      throw new SupabaseAuthRequestError(
        isRecord(payload) ? errorMessage(payload as SupabaseTokenResponse, response.status) : "SUPABASE_PASSWORD_UPDATE_FAILED",
        response.status,
      );
    }
  }

  async signOut(): Promise<void> {
    const accessToken = this.session?.accessToken;
    try {
      if (accessToken) {
        const { url, key } = configuration();
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
        try {
          await fetch(`${url}/auth/v1/logout`, {
            method: "POST",
            headers: { apikey: key, authorization: `Bearer ${accessToken}` },
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timeout);
        }
      }
    } finally {
      // Local credentials are always discarded, even when the revocation request
      // cannot reach Supabase. A later sign-in must establish a fresh session.
      await this.clearLocalSession();
    }
  }

  private async clearLocalSession(): Promise<void> {
    // Clear in-memory identity and notify the UI before touching persistent
    // storage. A SecureStore deletion failure must not leave the app appearing
    // authenticated after local sign-out or a terminal refresh rejection.
    this.session = null;
    this.publish({ status: "signed_out" });
    await SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY);
  }
}

export const runnerSupabaseAuth = new RunnerSupabaseAuth();
