# Node HTTP Adapter

**Status:** Implemented adapter; not a deployed API service.

## Purpose

RUNNER's API handlers use the Fetch `Request`/`Response` contract. The Node HTTP adapter mounts those handlers on Node.js 24's built-in HTTP server without adding a web framework dependency.

## Example

For a complete host composition that shares one verified authenticator across mission, operations and custody handlers, see the [Node runtime composition guide](NODE-RUNTIME-COMPOSITION.md).

```ts
import { createNodeHttpServer } from "../../src/server/node-http-adapter.ts";
import { createRunnerApiRouter } from "../../src/api/http-router.ts";

const router = createRunnerApiRouter(dependencies);
const server = createNodeHttpServer(router, {
  publicOrigin: process.env.PUBLIC_ORIGIN ?? "http://127.0.0.1:3000",
  maxBodyBytes: 1_048_576,
});

server.listen(
  Number(process.env.PORT ?? 3000),
  process.env.BIND_HOST ?? "127.0.0.1",
);
```

The example's `dependencies` must be composed by the host with a verified identity provider, PostgreSQL repositories, pricing and screening providers, and operations/custody handlers. Never derive an authenticated principal from a request body or client-supplied account identifier.

## Security properties

- Requires an HTTPS public origin except for loopback development origins.
- Constructs request URLs from the configured public origin, never the inbound `Host` header.
- Removes untrusted `Forwarded`, `X-Forwarded-*` and `X-Real-IP` headers. The adapter does not infer proxy trust.
- Enforces a 16 KiB request-header limit and a 1 MiB request-body limit by default (maximum configurable limit: 10 MiB).
- Rejects request bodies on GET and HEAD requests.
- Sets bounded header, request and keep-alive timeouts.
- Streams Fetch responses with backpressure and cancels the stream when the client disconnects.
- Returns generic 500 responses; detailed errors are passed only to the host logger.
- Does not enable CORS or expose an unauthenticated admin route.

## Deployment boundary

This adapter is not a complete production runtime. The host must still provide TLS termination, private network binding, rate limiting, verified JWT/session authentication, database pool lifecycle, migrations, background workers, secrets management, structured logging, metrics, health/readiness policy and graceful shutdown.

When deployed behind a reverse proxy, configure `publicOrigin` as the externally visible HTTPS origin and bind the Node server only to a private interface. The proxy must not be treated as trusted for client identity unless a separate explicit proxy trust policy is implemented.

Use `server.close()` during host shutdown and wait for the callback before process exit. The adapter does not force-close active requests or own process signals.
