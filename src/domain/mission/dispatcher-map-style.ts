const MAX_STYLE_URL_LENGTH = 2_048;
const BLOCKED_HOSTS = new Set([
  "demotiles.maplibre.org",
  "tile.openstreetmap.org",
]);

function isIpLiteral(hostname: string): boolean {
  return hostname.startsWith("[") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname);
}

function isValidDnsHostname(hostname: string): boolean {
  if (hostname.length > 253 || !hostname.includes(".")) return false;
  const labels = hostname.split(".");
  return labels.length >= 2 && labels.every((label) =>
    label.length >= 1 &&
    label.length <= 63 &&
    /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label)
  );
}

function isBlockedTileHost(hostname: string): boolean {
  return BLOCKED_HOSTS.has(hostname) ||
    hostname.endsWith(".tile.openstreetmap.org");
}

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

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, "");
  // URL normalizes the default HTTPS port (:443) to an empty parsed.port.
  // Inspect the original authority so every explicitly supplied port is rejected.
  const authority = /^https:\/\/([^/?#]*)/i.exec(candidate)?.[1];
  if (
    authority === undefined ||
    authority.includes(":") ||
    parsed.protocol !== "https:" ||
    !isValidDnsHostname(hostname) ||
    isIpLiteral(hostname) ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.search !== "" ||
    parsed.hash !== "" ||
    parsed.port !== "" ||
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    hostname.endsWith(".lan") ||
    hostname.endsWith(".home.arpa") ||
    isBlockedTileHost(hostname)
  ) {
    return null;
  }

  return parsed.toString();
}
