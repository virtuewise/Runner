const MAX_STYLE_URL_LENGTH = 2_048;
const BLOCKED_HOSTS = new Set([
  "demotiles.maplibre.org",
  "tile.openstreetmap.org",
]);

/**
 * Validate a deployment-supplied public map style URL.
 *
 * Map styles are optional: invalid or absent configuration disables the
 * embedded map and leaves the dispatcher textual / external-map fallback.
 * Credentials in URL userinfo, query strings and fragments are rejected so
 * access tokens cannot be accidentally baked into the mobile bundle URL.
 */
export function resolveDispatcherMapStyleUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const candidate = value.trim();
  if (!candidate || candidate.length > MAX_STYLE_URL_LENGTH) return null;

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:" ||
      !parsed.hostname ||
      parsed.username !== "" ||
      parsed.password !== "" ||
      parsed.search !== "" ||
      parsed.hash !== "" ||
      parsed.port !== "" ||
      parsed.hostname === "localhost" ||
      parsed.hostname.endsWith(".localhost") ||
      parsed.hostname.endsWith(".local") ||
      BLOCKED_HOSTS.has(parsed.hostname.toLowerCase())) return null;

  return parsed.toString();
}
