# PostgreSQL Runtime Composition

**Status:** Runtime composition factory implemented and tested with repository adapters. Production providers, custody authorization and deployment are not configured.

## What it composes

`createRunnerPostgresRuntime` takes one shared node-postgres pool and wires:

- Mission persistence.
- Execution, dispatch and custody repositories.
- Runner availability/location persistence.
- Incident persistence and network-operations read models.
- The verified-bearer Node API runtime and its `/ready` probe.
- The transactional outbox store and supervised polling worker.

The factory does not listen on a port. The host owns the bind address and calls `runtime.server.listen(...)`.

## Host dependencies

The host must provide:

- A `Pool` created with `createRunnerPostgresPool`.
- A cryptographic access-token verifier and issuer/audience configuration.
- Pricing, distance-estimation and manifest-screening providers.
- A custody authorization implementation that verifies the current mission, leg assignments and both handover parties against authoritative state.
- An idempotent outbox publisher that deduplicates by message ID.
- Error logging and optional batch metrics.

There is deliberately no permissive custody authorization fallback. Do not substitute client-supplied actor IDs or decoded-but-unverified token claims.

## Example

```ts
import { createRunnerPostgresRuntime } from "../../src/server/postgres-runtime.ts";
import { createRunnerPostgresPool } from "../../src/server/postgres-pool.ts";
import { createTrustedAccessTokenVerifier } from "./identity-provider.ts";
import { createCustodyAuthorization } from "./custody-authorization.ts";
import { createNotificationPublisher } from "./notification-provider.ts";

const onError = (error: unknown) => {
  logger.error({ error }, "RUNNER runtime error");
};
const pool = createRunnerPostgresPool({
  connectionString: process.env.DATABASE_URL!,
  ssl:
    process.env.DATABASE_SSL === undefined
      ? undefined
      : process.env.DATABASE_SSL === "true",
  caCertificate: process.env.DATABASE_CA_PEM || undefined,
  onError,
});
const runtime = createRunnerPostgresRuntime(
  {
    pool,
    accessTokenVerifier: createTrustedAccessTokenVerifier(),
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
    custodyAuthorization: createCustodyAuthorization(pool),
    outboxPublisher: createNotificationPublisher(),
    onError,
  },
  { publicOrigin: process.env.PUBLIC_ORIGIN! },
);

runtime.server.listen(
  Number(process.env.PORT ?? 3000),
  process.env.BIND_HOST ?? "127.0.0.1",
);

const shutdown = async () => {
  await runtime.close();
};
process.once("SIGTERM", () => {
  void shutdown();
});
process.once("SIGINT", () => {
  void shutdown();
});
```

All provider and authorization factories in this example are host implementations, not bundled integrations.

## Lifecycle and guarantees

- The outbox worker starts polling when the runtime is created.
- The host must listen immediately or call `runtime.close()` if startup fails.
- `runtime.close()` stops the worker, closes the HTTP server if listening, then ends the shared pool. It is safe to call more than once.
- `/health` is a liveness response. `/ready` executes a bounded `SELECT 1` probe and returns only ready/not-ready status.
- Outbox delivery remains at-least-once. Provider idempotency is mandatory.

## Still not production-ready

This factory does not run migrations, provision PostgreSQL, implement an identity provider, or implement the custody authorization adapter. It also does not configure pricing or screening providers, deploy background workers, or provide a notification service.

Production still requires migration orchestration, private networking, secrets, TLS, backups/restore, metrics/alerts, rate limiting, provider timeouts and operational signoff.
