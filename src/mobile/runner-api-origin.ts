/** Resolve a configured Runner API origin without accepting unsafe or ambiguous URLs. */
export function resolveRunnerApiOrigin(value: string | null | undefined): string {
  const raw = value?.trim();
  if (!raw) throw new Error("RUNNER_API_NOT_CONFIGURED");

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("RUNNER_API_URL_INVALID");
  }

  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname.toLowerCase());
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) ||
      url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("RUNNER_API_URL_MUST_BE_A_CLEAN_HTTPS_ORIGIN");
  }

  return url.origin;
}
