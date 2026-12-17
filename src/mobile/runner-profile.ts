import { runnerSupabaseAuth } from "./supabase-auth.ts";

export type RunnerAgenda = "runner" | "requester" | "dispatcher" | "trust_operator";

export type RunnerRoleRequestStatus = "pending" | "approved" | "declined" | "withdrawn";

export interface RunnerRoleRequest {
  readonly requestedRole: RunnerAgenda;
  readonly status: RunnerRoleRequestStatus;
}

export interface RunnerProfile {
  readonly id: string;
  readonly displayName: string | null;
  readonly avatarPath: string | null;
  readonly avatarUrl: string | null;
  readonly phone: string | null;
  readonly preferredLocale: string;
  readonly preferences: Readonly<Record<string, unknown>>;
  readonly roleRequests: readonly RunnerRoleRequest[];
  /** Latest request retained for callers that only need a single agenda. */
  readonly roleRequest: RunnerRoleRequest | null;
}

const REQUEST_TIMEOUT_MS = 12_000;
const ROLE_REQUESTS = new Set<RunnerAgenda>(["runner", "requester", "dispatcher", "trust_operator"]);

function signedInUserId(): string | null {
  const state = runnerSupabaseAuth.getState();
  return state.status === "signed_in" ? state.user.id : null;
}

function config(): { readonly url: string; readonly key: string } {
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !key) throw new Error("SUPABASE_PROFILE_NOT_CONFIGURED");
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" && parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") {
    throw new Error("SUPABASE_PROFILE_REQUIRES_HTTPS");
  }
  return { url: parsed.origin, key };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredString(value: unknown, code: string): string {
  if (typeof value !== "string" || value.length < 1) throw new Error(code);
  return value;
}

function parseProfile(value: unknown): RunnerProfile {
  if (!isRecord(value)) throw new Error("SUPABASE_PROFILE_INVALID_RESPONSE");
  const preferences = isRecord(value.preferences) ? value.preferences : {};
  return {
    id: requiredString(value.id, "SUPABASE_PROFILE_INVALID_ID"),
    displayName: typeof value.display_name === "string" ? value.display_name : null,
    avatarPath: typeof value.avatar_url === "string" ? value.avatar_url : null,
    avatarUrl: null,
    phone: typeof value.phone === "string" ? value.phone : null,
    preferredLocale: typeof value.preferred_locale === "string" ? value.preferred_locale : "en",
    preferences,
    roleRequests: [],
    roleRequest: null,
  };
}

async function request(path: string, init: RequestInit = {}): Promise<unknown> {
  const accessToken = await runnerSupabaseAuth.getAccessToken();
  if (!accessToken) throw new Error("SUPABASE_PROFILE_SESSION_REQUIRED");
  const { url, key } = config();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`${url}${path}`, {
      ...init,
      headers: {
        apikey: key,
        authorization: `Bearer ${accessToken}`,
        accept: "application/json",
        ...(init.body ? { "content-type": "application/json" } : {}),
        ...init.headers,
      },
      signal: controller.signal,
    });
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok) throw new Error(`SUPABASE_PROFILE_REQUEST_FAILED_${response.status}`);
    return payload;
  } finally {
    clearTimeout(timer);
  }
}

async function signedAvatarUrl(path: string): Promise<string | null> {
  try {
    const payload = await request(`/storage/v1/object/sign/runner-avatars/${path}`, {
      method: "POST",
      body: JSON.stringify({ expiresIn: 3600 }),
    });
    if (isRecord(payload) && typeof payload.signedURL === "string") {
      const { url } = config();
      return `${url}/storage/v1${payload.signedURL}`;
    }
  } catch {
    // A profile remains usable when a stale/deleted avatar cannot be signed.
  }
  return null;
}

export async function getRunnerProfile(): Promise<RunnerProfile> {
  const userId = signedInUserId();
  if (!userId) throw new Error("SUPABASE_PROFILE_SESSION_REQUIRED");
  const rows = await request(`/rest/v1/profiles?select=id,display_name,avatar_url,phone,preferred_locale,preferences&id=eq.${encodeURIComponent(userId)}&limit=1`);
  if (!Array.isArray(rows) || !isRecord(rows[0])) throw new Error("SUPABASE_PROFILE_NOT_FOUND");
  const profile = parseProfile(rows[0]);
  const requests = await request(`/rest/v1/runner_role_requests?select=requested_role,status&user_id=eq.${encodeURIComponent(userId)}&order=created_at.desc`);
  const roleRequests: RunnerRoleRequest[] = Array.isArray(requests)
    ? requests.flatMap((row): RunnerRoleRequest[] => {
        if (!isRecord(row) || !ROLE_REQUESTS.has(row.requested_role as RunnerAgenda)) return [];
        if (!["pending", "approved", "declined", "withdrawn"].includes(String(row.status))) return [];
        return [{ requestedRole: row.requested_role as RunnerAgenda, status: row.status as RunnerRoleRequestStatus }];
      })
    : [];
  return { ...profile, roleRequests, roleRequest: roleRequests[0] ?? null, avatarUrl: profile.avatarPath ? await signedAvatarUrl(profile.avatarPath) : null };
}

export async function updateRunnerProfile(input: {
  readonly displayName: string;
  readonly phone: string;
  readonly preferredLocale: string;
  readonly preferences: Readonly<Record<string, unknown>>;
}): Promise<RunnerProfile> {
  const displayName = input.displayName.trim();
  const phone = input.phone.trim();
  const locale = input.preferredLocale.trim();
  if (displayName.length < 1 || displayName.length > 80) throw new Error("PROFILE_DISPLAY_NAME_INVALID");
  if (phone && (phone.length < 7 || phone.length > 32)) throw new Error("PROFILE_PHONE_INVALID");
  if (locale.length < 2 || locale.length > 35) throw new Error("PROFILE_LOCALE_INVALID");
  await request("/rest/v1/profiles?select=id,display_name,avatar_url,phone,preferred_locale,preferences", {
    method: "PATCH",
    headers: { prefer: "return=minimal" },
    body: JSON.stringify({ display_name: displayName, phone: phone || null, preferred_locale: locale, preferences: input.preferences }),
  });
  return await getRunnerProfile();
}

export async function requestRunnerAgenda(requestedRole: RunnerAgenda): Promise<void> {
  if (!ROLE_REQUESTS.has(requestedRole)) throw new Error("PROFILE_ROLE_REQUEST_INVALID");
  const userId = signedInUserId();
  if (!userId) throw new Error("SUPABASE_PROFILE_SESSION_REQUIRED");
  await request("/rest/v1/runner_role_requests?on_conflict=user_id,requested_role", {
    method: "POST",
    headers: { prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ user_id: userId, requested_role: requestedRole, status: "pending" }),
  });
}

export async function updateRunnerEmail(email: string): Promise<void> {
  const normalized = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) || normalized.length > 254) throw new Error("PROFILE_EMAIL_INVALID");
  await request("/auth/v1/user", { method: "PUT", body: JSON.stringify({ email: normalized }) });
}

export async function uploadRunnerAvatar(asset: { readonly uri: string; readonly mimeType?: string | null }): Promise<RunnerProfile> {
  const userId = signedInUserId();
  if (!userId) throw new Error("SUPABASE_PROFILE_SESSION_REQUIRED");
  const accessToken = await runnerSupabaseAuth.getAccessToken();
  if (!accessToken) throw new Error("SUPABASE_PROFILE_SESSION_REQUIRED");
  const { url, key } = config();
  const response = await fetch(asset.uri);
  if (!response.ok) throw new Error("PROFILE_AVATAR_READ_FAILED");
  const blob = await response.blob();
  if (blob.size > 5 * 1024 * 1024) throw new Error("PROFILE_AVATAR_TOO_LARGE");
  const mimeType = asset.mimeType && /^image\/(jpeg|png|webp)$/.test(asset.mimeType) ? asset.mimeType : "image/jpeg";
  const path = `${userId}/avatar-${Date.now()}.${mimeType === "image/png" ? "png" : mimeType === "image/webp" ? "webp" : "jpg"}`;
  const upload = await fetch(`${url}/storage/v1/object/runner-avatars/${path}`, {
    method: "POST",
    headers: { apikey: key, authorization: `Bearer ${accessToken}`, "content-type": mimeType, "x-upsert": "true" },
    body: blob,
  });
  if (!upload.ok) throw new Error(`PROFILE_AVATAR_UPLOAD_FAILED_${upload.status}`);
  await request("/rest/v1/profiles", {
    method: "PATCH",
    headers: { prefer: "return=minimal" },
    body: JSON.stringify({ avatar_url: path }),
  });
  return await getRunnerProfile();
}
