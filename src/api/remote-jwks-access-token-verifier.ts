import { Buffer } from "node:buffer";
import {
  createPublicKey,
  verify as verifySignature,
  type KeyObject,
} from "node:crypto";

export interface RemoteJwksAccessTokenVerifierOptions {
  /** Trusted issuer JWKS endpoint. HTTPS is required outside loopback development. */
  readonly jwksUri: string;
  readonly fetch?: typeof fetch;
  readonly cacheTtlMs?: number;
  readonly minRefreshIntervalMs?: number;
  readonly requestTimeoutMs?: number;
  readonly maxResponseBytes?: number;
  readonly now?: () => number;
}

interface JsonRecord {
  readonly [key: string]: unknown;
}

const DEFAULT_CACHE_TTL_MS = 300_000;
const DEFAULT_MIN_REFRESH_INTERVAL_MS = 5_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 5_000;
const DEFAULT_MAX_RESPONSE_BYTES = 65_536;
const MAX_JWKS_KEYS = 100;
const MAX_RSA_MODULUS_BITS = 8_192;
const PRIVATE_JWK_MEMBERS = ["d", "p", "q", "dp", "dq", "qi", "oth"] as const;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function boundedInteger(
  value: number | undefined,
  fallback: number,
  name: string,
  minimum: number,
  maximum: number,
): number {
  const resolved = value ?? fallback;
  if (!Number.isSafeInteger(resolved) || resolved < minimum || resolved > maximum) {
    throw new Error(`${name} must be an integer between ${minimum} and ${maximum}`);
  }
  return resolved;
}

function validateJwksUri(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("jwksUri must be an absolute URL");
  }

  const loopback = ["localhost", "127.0.0.1", "[::1]", "::1"].includes(url.hostname.toLowerCase());
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new Error("jwksUri must use HTTPS except on loopback");
  }
  if (url.username || url.password || url.hash || url.hostname.length === 0) {
    throw new Error("jwksUri must not contain credentials or a fragment");
  }
  return url;
}

function decodeBase64Url(value: string, name: string): Buffer {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error(`${name} is not valid base64url`);
  }
  return Buffer.from(value, "base64url");
}

function parseJsonSegment(value: string): JsonRecord | null {
  try {
    const bytes = decodeBase64Url(value, "JWT segment");
    const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function parseJwksKeys(value: unknown): Map<string, KeyObject> {
  if (!isRecord(value) || !Array.isArray(value.keys) || value.keys.length < 1 ||
      value.keys.length > MAX_JWKS_KEYS) {
    throw new Error("JWKS response must contain between 1 and 100 keys");
  }

  const keys = new Map<string, KeyObject>();
  for (const candidate of value.keys) {
    if (!isRecord(candidate)) throw new Error("JWKS contains a malformed key");
    if (PRIVATE_JWK_MEMBERS.some(member => member in candidate)) {
      throw new Error("JWKS must not publish private key material");
    }
    if (candidate.use === "enc" ||
        (candidate.use !== undefined && candidate.use !== "sig") ||
        (candidate.key_ops !== undefined &&
          (!Array.isArray(candidate.key_ops) || !candidate.key_ops.includes("verify")))) continue;

    const kid = candidate.kid;
    if (typeof kid !== "string" || kid.length < 1 || kid.length > 128) {
      throw new Error("JWKS contains an invalid signing key ID");
    }
    if (keys.has(kid)) throw new Error("JWKS contains duplicate key IDs");

    let key: KeyObject;
    if (candidate.kty === "RSA" && (candidate.alg === undefined || candidate.alg === "RS256")) {
      if (typeof candidate.n !== "string" || typeof candidate.e !== "string")
        throw new Error("JWKS contains an invalid RSA signing key");
      decodeBase64Url(candidate.n, "RSA modulus");
      decodeBase64Url(candidate.e, "RSA exponent");
      try {
        key = createPublicKey({ key: { kty: "RSA", n: candidate.n, e: candidate.e }, format: "jwk" });
      } catch {
        throw new Error("JWKS contains an invalid RSA public key");
      }
      const modulusBits = key.asymmetricKeyDetails?.modulusLength;
      if (key.asymmetricKeyType !== "rsa" || modulusBits === undefined ||
          modulusBits < 2_048 || modulusBits > MAX_RSA_MODULUS_BITS)
        throw new Error("JWKS RSA keys must be between 2048 and 8192 bits");
    } else if (candidate.kty === "EC" && candidate.crv === "P-256" &&
               (candidate.alg === undefined || candidate.alg === "ES256")) {
      if (typeof candidate.x !== "string" || typeof candidate.y !== "string")
        throw new Error("JWKS contains an invalid ES256 signing key");
      decodeBase64Url(candidate.x, "EC x coordinate");
      decodeBase64Url(candidate.y, "EC y coordinate");
      try {
        key = createPublicKey({ key: { kty: "EC", crv: "P-256", x: candidate.x, y: candidate.y }, format: "jwk" });
      } catch {
        throw new Error("JWKS contains an invalid ES256 public key");
      }
      if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1")
        throw new Error("JWKS ES256 keys must use P-256");
    } else {
      continue;
    }
    keys.set(kid, key);
  }

  if (keys.size === 0) throw new Error("JWKS contains no supported RS256 or ES256 signing keys");
  return keys;
}

async function readBoundedBody(response: Response, maximumBytes: number): Promise<string> {
  const declaredLength = response.headers.get("content-length");
  if (declaredLength !== null) {
    if (!/^(0|[1-9][0-9]*)$/.test(declaredLength) || Number(declaredLength) > maximumBytes) {
      throw new Error("JWKS response exceeds the configured size limit");
    }
  }
  if (!response.body) throw new Error("JWKS response body is empty");

  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maximumBytes) {
        await reader.cancel();
        throw new Error("JWKS response exceeds the configured size limit");
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
}

/**
 * Verifies compact RS256 and ES256 JWT signatures against a pinned JWKS endpoint.
 *
 * Claim validation (issuer, audience, expiry, not-before and RUNNER role) remains
 * the responsibility of createBearerAuthenticator. Unknown key IDs trigger a
 * throttled JWKS refresh; network and parsing failures fail closed.
 */
export function createRemoteJwksAccessTokenVerifier(
  options: RemoteJwksAccessTokenVerifierOptions,
) {
  const jwksUri = validateJwksUri(options.jwksUri);
  const fetchImpl = options.fetch ?? fetch;
  const cacheTtlMs = boundedInteger(
    options.cacheTtlMs,
    DEFAULT_CACHE_TTL_MS,
    "cacheTtlMs",
    1_000,
    3_600_000,
  );
  const minRefreshIntervalMs = boundedInteger(
    options.minRefreshIntervalMs,
    DEFAULT_MIN_REFRESH_INTERVAL_MS,
    "minRefreshIntervalMs",
    250,
    60_000,
  );
  const requestTimeoutMs = boundedInteger(
    options.requestTimeoutMs,
    DEFAULT_REQUEST_TIMEOUT_MS,
    "requestTimeoutMs",
    100,
    30_000,
  );
  const maxResponseBytes = boundedInteger(
    options.maxResponseBytes,
    DEFAULT_MAX_RESPONSE_BYTES,
    "maxResponseBytes",
    1_024,
    1_048_576,
  );
  const now = options.now ?? Date.now;

  let signingKeys = new Map<string, KeyObject>();
  let expiresAt = 0;
  let lastRefreshAt = Number.NEGATIVE_INFINITY;
  let refreshPromise: Promise<void> | undefined;

  const refresh = (): Promise<void> => {
    if (refreshPromise) return refreshPromise;
    lastRefreshAt = now();
    const current = (async () => {
      const response = await fetchImpl(jwksUri, {
        method: "GET",
        headers: { accept: "application/json, application/jwk-set+json" },
        redirect: "error",
        signal: AbortSignal.timeout(requestTimeoutMs),
      });
      if (!response.ok) throw new Error("JWKS endpoint returned an unsuccessful response");

      const contentType = (response.headers.get("content-type") ?? "")
        .split(";", 1)[0]!
        .trim()
        .toLowerCase();
      if (contentType !== "application/json" && contentType !== "application/jwk-set+json") {
        throw new Error("JWKS endpoint returned an unsupported content type");
      }

      let document: unknown;
      try {
        document = JSON.parse(await readBoundedBody(response, maxResponseBytes));
      } catch (error) {
        if (error instanceof Error && error.message.startsWith("JWKS")) throw error;
        throw new Error("JWKS endpoint returned invalid JSON");
      }
      const nextKeys = parseJwksKeys(document);
      signingKeys = nextKeys;
      expiresAt = now() + cacheTtlMs;
    })().finally(() => {
      refreshPromise = undefined;
    });
    refreshPromise = current;
    return current;
  };

  const getSigningKey = async (kid: string): Promise<KeyObject | null> => {
    let currentTime = now();
    if (refreshPromise) {
      await refreshPromise;
    } else if (currentTime >= expiresAt) {
      if (currentTime - lastRefreshAt < minRefreshIntervalMs) {
        throw new Error("JWKS refresh is temporarily throttled");
      }
      await refresh();
    }

    const cached = signingKeys.get(kid);
    if (cached) return cached;

    currentTime = now();
    if (refreshPromise) {
      await refreshPromise;
    } else if (currentTime - lastRefreshAt < minRefreshIntervalMs) {
      return null;
    } else {
      await refresh();
    }
    return signingKeys.get(kid) ?? null;
  };

  return {
    async verify(token: string): Promise<unknown> {
      if (typeof token !== "string" || token.length < 20 || token.length > 8_192) return null;
      const parts = token.split(".");
      if (parts.length !== 3 || parts.some(part => part.length === 0)) return null;

      const [encodedHeader, encodedPayload, encodedSignature] = parts as [string, string, string];
      const header = parseJsonSegment(encodedHeader);
      if (!header ||
          (header.alg !== "RS256" && header.alg !== "ES256") ||
          typeof header.kid !== "string" ||
          header.kid.length < 1 ||
          header.kid.length > 128 ||
          header.crit !== undefined ||
          header.b64 === false ||
          header.jku !== undefined ||
          header.x5u !== undefined) {
        return null;
      }

      const payload = parseJsonSegment(encodedPayload);
      if (!payload) return null;

      let signature: Buffer;
      try {
        signature = decodeBase64Url(encodedSignature, "JWT signature");
      } catch {
        return null;
      }

      const key = await getSigningKey(header.kid);
      if (!key) return null;

      const signingInput = Buffer.from(`${encodedHeader}.${encodedPayload}`, "ascii");
      try {
        if (header.alg === "RS256") {
          if (key.asymmetricKeyType !== "rsa" || !verifySignature("RSA-SHA256", signingInput, key, signature)) return null;
        } else {
          if (key.asymmetricKeyType !== "ec" || signature.length !== 64 ||
              !verifySignature("sha256", signingInput, { key, dsaEncoding: "ieee-p1363" }, signature)) return null;
        }
      } catch {
        return null;
      }
      return payload;
    },
  };
}
