# Supervised PostgreSQL Runtime

**Status:** Integrated runtime composition implemented and CI-tested; no production host or provider is configured.

## Purpose

`startRunnerPostgresProcess` connects the existing PostgreSQL repository composition, verified-bearer Node API, transactional outbox worker and process supervisor under one lifecycle. It avoids a second framework and uses the same PostgreSQL pool for request repositories, readiness and outbox processing.

## Host example

```ts
import { createRunnerPostgresPool } from "../../src/server/postgres-pool.ts";
import { startRunnerPostgresProcess } from "../../src/server/runner-postgres-process.ts";
import {
  createRemoteJwksAccessTokenVerifier,
} from "../../src/api/remote-jwks-access-token-verifier.ts";
import { createNotificationPublisher } from "./notification-provider.ts";

const accessTokenVerifier = createRemoteJwksAccessTokenVerifier({
  jwksUri: process.env.AUTH_JWKS_URI!,
});
const onError = (error: unknown) =>
  logger.error({ error }, "RUNNER process error");
const pool = createRunnerPostgresPool({
  connectionString: process.env.DATABASE_URL!,
  onError: (error) => onError(error),
});

const runtime = await startRunnerPostgresProcess({
  pool,
  host: process.env.BIND_HOST ?? "127.0.0.1",
  port: Number(process.env.PORT ?? 3000),
  http: { publicOrigin: process.env.PUBLIC_ORIGIN! },
  accessTokenVerifier,
  bearerAuthentication: {
    issuer: process.env.AUTH_ISSUER!,
    audience: process.env.AUTH_AUDIENCE!,
  },
  mission: {
    pricingPolicy,
    estimateDistanceMetres,
    screenManifest,
    pricingServiceActorId: "runner-pricing",
  },
  outboxPublisher: createNotificationPublisher(),
  onError,
});

// The supervisor installs SIGTERM and SIGINT handlers by default.
// Embedding hosts can set installSignalHandlers: false and call runtime.stop().
```

The RS256 verifier is built in; the host configures its trusted JWKS URI, issuer, audience and key-rotation policy. Mission policies, notification publisher and logger remain host implementations. Do not use permissive screening defaults, client-supplied actor identities or a publisher that is not idempotent by outbox message ID.

## Lifecycle guarantees

- Builds the PostgreSQL repository composition and Node API around one shared pool.
- Starts listening before the outbox worker begins polling.
- Closes the pool if composition, HTTP binding or worker startup fails.
- Installs SIGTERM and SIGINT handlers by default; shutdown is idempotent.
- Stops accepting HTTP requests and drains in-flight requests while the active outbox batch settles.
- Closes PostgreSQL only after HTTP and worker shutdown have settled.
- Attempts every cleanup stage and reports multiple failures with `AggregateError`.
- Uses `/ready` for a bounded PostgreSQL readiness probe; it does not expose database errors.

The pool is owned by the runtime after it is passed to `startRunnerPostgresProcess`. Do not call `pool.end()` separately after successful startup; call `runtime.stop()`.

## Required deployment steps

- Apply versioned database migrations before starting the process. This runtime does not run migrations automatically.
- Supply TLS termination and bind the Node listener to a private interface.
- Configure a trusted JWKS URI, issuer, audience and key-rotation policy.
- Supply real pricing, distance and manifest-screening policies.
- Supply a private notification provider with delivery timeouts and idempotency by outbox message ID.
- Configure secrets, rate limits, structured logs, metrics, alerts, backup/restore and an outer process-manager termination grace period.
- Complete real-device, end-to-end, load, resilience and independent security testing.

Outbox delivery is at-least-once. Provider idempotency is mandatory. A successful CI run is not a production deployment or go-live approval; the production gate remains NOT APPROVED.
