export interface ApiEventStreamResponse {
  readonly status: number;
  readonly headers: HeadersInit;
  readonly chunks: AsyncIterable<string>;
}

export interface ApiSessionOptions {
  readonly baseUrl: string;
  readonly getAccessToken: () => Promise<string | null>;
  readonly fetchImpl?: typeof fetch;
  /**
   * Platform-owned streaming adapter. React Native fetch streaming support is
   * not assumed; a host must explicitly provide and validate this capability.
   */
  readonly openEventStream?: (
    input: URL,
    init: { readonly headers: Headers; readonly signal: AbortSignal },
  ) => Promise<ApiEventStreamResponse>;
}

export class ApiSessionError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfterSeconds: number | undefined;
  constructor(status: number, code: string, retryAfterSeconds?: number) {
    super(code);
    this.name = "ApiSessionError";
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function resolveApiUrl(path: string, base: URL): URL {
  if (!path.startsWith("/v1/") || path.startsWith("//"))
    throw new Error("API path must be an absolute v1 route");
  const url = new URL(path, base);
  if (url.origin !== base.origin || !url.pathname.startsWith("/v1/"))
    throw new Error("API path escaped configured v1 origin");
  return url;
}

function authenticatedHeaders(token: string, accept: string): Headers {
  const headers = new Headers();
  headers.set("authorization", `Bearer ${token}`);
  headers.set("accept", accept);
  headers.set("cache-control", "no-store");
  return headers;
}

/** A short-lived authenticated API session. Token storage/refresh stays with the platform identity SDK. */
export function createApiSession(options: ApiSessionOptions) {
  const base = new URL(options.baseUrl);
  if (base.protocol !== "https:" && base.hostname !== "localhost" && base.hostname !== "127.0.0.1")
    throw new Error("RUNNER API sessions require HTTPS");
  const fetcher = options.fetchImpl ?? fetch;

  async function accessToken(): Promise<string> {
    const token = await options.getAccessToken();
    if (!token || token.length > 8192) throw new ApiSessionError(401, "UNAUTHENTICATED");
    return token;
  }

  async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const url = resolveApiUrl(path, base);
    const token = await accessToken();
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${token}`);
    headers.set("accept", "application/json");
    if (init.body !== undefined && !headers.has("content-type")) headers.set("content-type", "application/json");
    headers.set("cache-control", "no-store");
    const response = await fetcher(url, { ...init, headers, cache: "no-store" });
    if (!response.ok) {
      let code = "API_ERROR";
      try {
        const payload = await response.json() as { error?: unknown };
        if (typeof payload.error === "string") code = payload.error;
        else if (payload.error && typeof payload.error === "object" &&
            typeof (payload.error as Record<string, unknown>).code === "string")
          code = (payload.error as Record<string, unknown>).code as string;
      } catch { /* retain generic error code */ }
      throw new ApiSessionError(response.status, code);
    }
    if (response.status === 204) return undefined as T;
    return await response.json() as T;
  }

  function hasUnsafeHeaderValue(value: string): boolean {
    for (let index = 0; index < value.length; index += 1) {
      const code = value.charCodeAt(index);
      if (code === 0 || code === 10 || code === 13) return true;
    }
    return false;
  }

  async function openEventStream(path: string, signal: AbortSignal, lastEventId?: string): Promise<ApiEventStreamResponse> {
    const url = resolveApiUrl(path, base);
    if (signal.aborted) throw new DOMException("The operation was aborted", "AbortError");
    if (!options.openEventStream)
      throw new ApiSessionError(501, "STREAMING_TRANSPORT_UNAVAILABLE");
    const token = await accessToken();
    if (signal.aborted) throw new DOMException("The operation was aborted", "AbortError");
    const headers = authenticatedHeaders(token, "text/event-stream");
    if (lastEventId !== undefined) {
      if (!lastEventId || lastEventId.length > 128 || hasUnsafeHeaderValue(lastEventId))
        throw new Error("Invalid Last-Event-ID header");
      headers.set("last-event-id", lastEventId);
    }
    const response = await options.openEventStream(url, { headers, signal });
    const responseHeaders = new Headers(response.headers);
    if (response.status !== 200) {
      const retryAfter = responseHeaders.get("retry-after");
      const parsedRetryAfter = retryAfter && /^\d{1,6}$/.test(retryAfter) ? Number(retryAfter) : undefined;
      throw new ApiSessionError(response.status, "EVENT_STREAM_HTTP_ERROR", parsedRetryAfter);
    }
    if (!responseHeaders.get("content-type")?.toLowerCase().startsWith("text/event-stream"))
      throw new ApiSessionError(502, "EVENT_STREAM_CONTENT_TYPE_INVALID");
    return response;
  }

  return {
    get: <T>(path: string) => request<T>(path, { method: "GET" }),
    post: <T>(path: string, body: unknown, headers?: HeadersInit) => request<T>(path, {
      method: "POST", body: JSON.stringify(body), ...(headers ? { headers } : {}),
    }),
    openEventStream,
  };
}
