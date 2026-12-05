import { Buffer } from "node:buffer";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";

export interface NodeHttpAdapterOptions {
  /** Canonical public origin used to construct Request.url; never derived from Host. */
  readonly publicOrigin: string;
  readonly maxBodyBytes?: number;
  readonly headersTimeoutMs?: number;
  readonly requestTimeoutMs?: number;
  readonly keepAliveTimeoutMs?: number;
  /** Receives unexpected handler/stream failures. Do not log credentials or request bodies. */
  readonly onError?: (error: unknown) => void;
}

export type FetchRequestHandler = (request: Request) => Promise<Response>;

class AdapterFault extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(code);
    this.name = "AdapterFault";
    this.status = status;
    this.code = code;
  }
}

const DEFAULT_MAX_BODY_BYTES = 1_048_576;
const MAX_BODY_BYTES = 10 * 1_048_576;
const HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te", // codespell:ignore te
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

function positiveInteger(value: number, name: string, maximum = 120_000): number {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) {
    throw new Error(`${name} must be a positive integer no greater than ${maximum}`);
  }
  return value;
}

function canonicalOrigin(value: string): URL {
  let origin: URL;
  try {
    origin = new URL(value);
  } catch {
    throw new Error("publicOrigin must be an absolute URL origin");
  }

  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
  if (origin.protocol !== "https:" && !(origin.protocol === "http:" && loopback)) {
    throw new Error("publicOrigin must use HTTPS except on loopback");
  }
  if (origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) {
    throw new Error("publicOrigin must not contain credentials, a path, query or fragment");
  }
  return origin;
}

function requestHeaders(incoming: IncomingMessage): Headers {
  const headers = new Headers();
  for (const [rawName, rawValue] of Object.entries(incoming.headers)) {
    if (rawValue === undefined) continue;
    const name = rawName.toLowerCase();
    if (
      name === "host" ||
      name === "forwarded" ||
      name === "x-real-ip" ||
      name.startsWith("x-forwarded-") ||
      HOP_BY_HOP_HEADERS.has(name)
    ) continue;

    const values = Array.isArray(rawValue) ? rawValue : [rawValue];
    try {
      for (const value of values) headers.append(name, value);
    } catch {
      throw new AdapterFault(400, "INVALID_HEADERS");
    }
  }

  // Host is intentionally omitted; Request.url carries the configured public origin.
  return headers;
}

function declaredContentLength(incoming: IncomingMessage): number | null {
  const value = incoming.headers["content-length"];
  if (value === undefined) return null;
  if (Array.isArray(value) || !/^(0|[1-9][0-9]*)$/.test(value)) {
    throw new AdapterFault(400, "INVALID_CONTENT_LENGTH");
  }
  const length = Number(value);
  if (!Number.isSafeInteger(length)) throw new AdapterFault(400, "INVALID_CONTENT_LENGTH");
  return length;
}

async function readRequestBody(
  incoming: IncomingMessage,
  method: string,
  maxBodyBytes: number,
): Promise<ArrayBuffer | undefined> {
  const declaredLength = declaredContentLength(incoming);
  const hasTransferEncoding = incoming.headers["transfer-encoding"] !== undefined;

  if (method === "GET" || method === "HEAD") {
    if ((declaredLength !== null && declaredLength > 0) || hasTransferEncoding) {
      incoming.resume();
      throw new AdapterFault(400, "REQUEST_BODY_NOT_ALLOWED");
    }
    return undefined;
  }

  if (declaredLength !== null && declaredLength > maxBodyBytes) {
    incoming.resume();
    throw new AdapterFault(413, "PAYLOAD_TOO_LARGE");
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  let exceededLimit = false;
  for await (const chunk of incoming) {
    if (exceededLimit) continue;
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += bytes.byteLength;
    if (totalBytes > maxBodyBytes) {
      exceededLimit = true;
      chunks.length = 0;
      continue;
    }
    chunks.push(bytes);
  }
  if (exceededLimit) throw new AdapterFault(413, "PAYLOAD_TOO_LARGE");
  if (totalBytes === 0) return undefined;
  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body.buffer;
}

async function toFetchRequest(
  incoming: IncomingMessage,
  outgoing: ServerResponse,
  origin: URL,
  maxBodyBytes: number,
): Promise<Request> {
  const method = incoming.method ?? "GET";
  const rawUrl = incoming.url ?? "/";
  if (!rawUrl.startsWith("/") || rawUrl.startsWith("//")) {
    throw new AdapterFault(400, "INVALID_REQUEST_TARGET");
  }

  let url: URL;
  try {
    url = new URL(rawUrl, origin);
  } catch {
    throw new AdapterFault(400, "INVALID_REQUEST_TARGET");
  }
  if (url.origin !== origin.origin || url.hash) throw new AdapterFault(400, "INVALID_REQUEST_TARGET");

  const controller = new AbortController();
  incoming.once("aborted", () => controller.abort());
  outgoing.once("close", () => {
    if (!outgoing.writableEnded) controller.abort();
  });

  const headers = requestHeaders(incoming);
  const body = await readRequestBody(incoming, method, maxBodyBytes);
  const init: RequestInit = { method, headers, signal: controller.signal };
  if (body !== undefined) init.body = body;

  try {
    return new Request(url, init);
  } catch {
    throw new AdapterFault(400, "INVALID_REQUEST");
  }
}

function waitForDrain(outgoing: ServerResponse): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      outgoing.off("drain", onDrain);
      outgoing.off("close", onClose);
      outgoing.off("error", onError);
    };
    const onDrain = () => {
      cleanup();
      resolve(true);
    };
    const onClose = () => {
      cleanup();
      resolve(false);
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    outgoing.once("drain", onDrain);
    outgoing.once("close", onClose);
    outgoing.once("error", onError);
  });
}

async function writeFetchResponse(
  outgoing: ServerResponse,
  response: Response,
  requestMethod: string,
): Promise<void> {
  outgoing.statusCode = response.status;
  if (response.statusText) outgoing.statusMessage = response.statusText;

  response.headers.forEach((value, name) => {
    if (name !== "set-cookie" && !HOP_BY_HOP_HEADERS.has(name.toLowerCase())) outgoing.setHeader(name, value);
  });

  const getSetCookie = (response.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  if (typeof getSetCookie === "function") {
    const cookies = getSetCookie.call(response.headers);
    if (cookies.length > 0) outgoing.setHeader("set-cookie", cookies);
  }

  if (requestMethod === "HEAD" || response.body === null) {
    if (requestMethod === "HEAD" && response.body !== null) {
      await response.body.cancel().catch(() => undefined);
    }
    outgoing.end();
    return;
  }

  const reader = response.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (outgoing.destroyed) {
        await reader.cancel();
        return;
      }
      if (!outgoing.write(Buffer.from(value))) {
        const drained = await waitForDrain(outgoing);
        if (!drained) {
          await reader.cancel();
          return;
        }
      }
    }
    outgoing.end();
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
}

function writeError(outgoing: ServerResponse, status: number, code: string): void {
  if (outgoing.destroyed || outgoing.headersSent) {
    outgoing.destroy();
    return;
  }
  const body = JSON.stringify({ error: code });
  outgoing.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    connection: "close",
  });
  outgoing.end(body);
}

/**
 * Adapts Node's HTTP/1 server to the Fetch Request/Response handlers used by RUNNER.
 *
 * TLS termination, authentication, database composition, rate limiting and deployment
 * remain responsibilities of the host. The adapter deliberately does not trust proxy
 * forwarding headers or the inbound Host header.
 */
export function createNodeHttpServer(
  handler: FetchRequestHandler,
  options: NodeHttpAdapterOptions,
): Server {
  const origin = canonicalOrigin(options.publicOrigin);
  const maxBodyBytes = positiveInteger(options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES, "maxBodyBytes", MAX_BODY_BYTES);
  const headersTimeout = positiveInteger(options.headersTimeoutMs ?? 10_000, "headersTimeoutMs");
  const requestTimeout = positiveInteger(options.requestTimeoutMs ?? 30_000, "requestTimeoutMs");
  const keepAliveTimeout = positiveInteger(options.keepAliveTimeoutMs ?? 5_000, "keepAliveTimeoutMs");
  if (headersTimeout > requestTimeout) {
    throw new Error("headersTimeoutMs must not exceed requestTimeoutMs");
  }

  return createServer({
    maxHeaderSize: 16 * 1024,
    headersTimeout,
    requestTimeout,
    keepAliveTimeout,
  }, (incoming, outgoing) => {
    const method = incoming.method ?? "GET";
    void (async () => {
      try {
        const request = await toFetchRequest(incoming, outgoing, origin, maxBodyBytes);
        const response = await handler(request);
        await writeFetchResponse(outgoing, response, method);
      } catch (error) {
        if (error instanceof AdapterFault) {
          writeError(outgoing, error.status, error.code);
          return;
        }
        try {
          options.onError?.(error);
        } catch {
          // Logging must not affect the response path.
        }
        writeError(outgoing, 500, "INTERNAL_ERROR");
      }
    })();
  });
}
