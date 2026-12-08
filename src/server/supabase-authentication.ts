import {
  createRemoteJwksAccessTokenVerifier,
  type RemoteJwksAccessTokenVerifierOptions,
} from "../api/remote-jwks-access-token-verifier.ts";
import type { BearerAuthenticationConfig } from "../api/bearer-authentication.ts";

export interface SupabaseAuthenticationOptions {
  /** Supabase project origin, e.g. https://project-ref.supabase.co. */
  readonly supabaseUrl: string;
  /** Supabase access tokens normally use the PostgreSQL audience "authenticated". */
  readonly audience: string;
  readonly fetch?: RemoteJwksAccessTokenVerifierOptions["fetch"];
  readonly cacheTtlMs?: number;
  readonly minRefreshIntervalMs?: number;
  readonly requestTimeoutMs?: number;
}

/**
 * Builds Runner's server-side Supabase identity verifier from a project origin.
 *
 * The issuer and JWKS URL are derived from the same validated origin so a
 * deployment cannot accidentally verify tokens against a different tenant.
 * The remote verifier accepts only its explicitly implemented RS256/ES256
 * algorithms and validates that each JWT algorithm matches its trusted JWK.
 */
export function createSupabaseAuthentication(options: SupabaseAuthenticationOptions) {
  let project: URL;
  try {
    project = new URL(options.supabaseUrl);
  } catch {
    throw new Error("SUPABASE_URL must be an absolute URL");
  }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(project.hostname.toLowerCase());
  if ((project.protocol !== "https:" && !(project.protocol === "http:" && loopback)) ||
      project.username || project.password || project.pathname !== "/" || project.search || project.hash) {
    throw new Error("SUPABASE_URL must be a clean HTTPS project origin (HTTP is allowed only on loopback)");
  }
  if (typeof options.audience !== "string" || !options.audience.trim() ||
      options.audience.length > 128 || options.audience !== options.audience.trim()) {
    throw new Error("SUPABASE_AUTH_AUDIENCE must be a non-empty, trimmed value of at most 128 characters");
  }

  const issuer = new URL("/auth/v1", project.origin).toString();
  const jwksUri = new URL("/auth/v1/.well-known/jwks.json", project.origin).toString();
  const accessTokenVerifier = createRemoteJwksAccessTokenVerifier({
    jwksUri,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    ...(options.cacheTtlMs === undefined ? {} : { cacheTtlMs: options.cacheTtlMs }),
    ...(options.minRefreshIntervalMs === undefined ? {} : { minRefreshIntervalMs: options.minRefreshIntervalMs }),
    ...(options.requestTimeoutMs === undefined ? {} : { requestTimeoutMs: options.requestTimeoutMs }),
  });
  const bearerAuthentication: BearerAuthenticationConfig = {
    issuer,
    audience: options.audience,
  };
  return { accessTokenVerifier, bearerAuthentication, issuer, jwksUri };
}
