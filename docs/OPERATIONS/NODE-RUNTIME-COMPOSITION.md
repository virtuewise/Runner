# Node Runtime Composition

**Status:** Implemented composition factory; production dependencies and deployment are not configured.

## Purpose

The Node runtime factory wires the existing mission, network-operations and custody handlers through one bearer authenticator, the explicit API router and the bounded Node HTTP adapter.

This removes host-side wiring drift: all three API groups use the same issuer/audience/claim validation and the same injected clock and ID factory.

## Host composition

```ts
import { createRunnerNodeServer } from "../../src/server/runner-node-runtime.ts";
import {
  createPostgresReadinessProbe,
  createRunnerPostgresPool,
} from "../../src/server/postgres-pool.ts";
import {
  createRemoteJwksAccessTokenVerifier,
} from "../../src/api/remote-jwks-access-token-verifier.ts";
import { createRunnerPostgresComposition } from "../../src/server/postgres-composition.ts";
import {
  pricingPolicy,
  estimateDistanceMetres,
  screenManifest,
  pricingServiceActorId,
} from "./mission-policies.ts";

const accessTokenVerifier = createRemoteJwksAccessTokenVerifier({
  jwksUri: process.env.AUTH_JWKS_URL!,
});

const onPostgresError = (error: Error) => {
  logger.error({ error }, "RUNNER PostgreSQL pool error");
};
const pool = createRunnerPostgresPool({
  connectionString: process.env.DATABASE_URL!,
  ssl:
    process.env.DATABASE_SSL === undefined
      ? undefined
      : process.env.DATABASE_SSL === "true",
  caCertificate: process.env.DATABASE_CA_PEM || undefined,
  onError: onPostgresError,
});
const repositories = createRunnerPostgresComposition(pool, {
  mission: {
    pricingPolicy,
    estimateDistanceMetres,
    screenManifest,
    pricingServiceActorId,
  },
});
const server = createRunnerNodeServer(
  {
    accessTokenVerifier,
    bearerAuthentication: {
      issuer: process.env.AUTH_ISSUER!,
      audience: process.env.AUTH_AUDIENCE!,
    },
    mission: repositories.missionApi,
    operations: repositories.operationsApi,
    custody: repositories.custodyApi,
    readinessCheck: createPostgresReadinessProbe(pool, onPostgresError),
  },
  {
    publicOrigin: process.env.PUBLIC_ORIGIN!,
    onError: (error) => logger.error({ error }, "RUNNER API request failed"),
  },
);

server.listen(
  Number(process.env.PORT ?? 3000),
  process.env.BIND_HOST ?? "127.0.0.1",
);
```

The example uses the built-in PostgreSQL repository composition and RS256 remote-JWKS verifier. Configure the identity provider's trusted JWKS URI, issuer, audience and key-rotation policy. The four mission policy providers and `logger` remain host implementations.

## Custody authorization

The PostgreSQL custody authorization adapter derives both handover participants from persisted mission ownership and leg assignments:

- Pickup: the authenticated requester releases to the Runner assigned to the first leg.
- Relay: the authenticated Runner on one assigned leg releases to the different Runner assigned to the immediately following leg.
- Final delivery: the authenticated Runner assigned to the final leg releases to the mission requester.
- Missing assignments, non-consecutive relay legs, mismatched principals, and terminal or held missions fail closed.

The recipient is never accepted from the request body. The adapter reads the authoritative recipient from PostgreSQL before the custody challenge is created.

## Authentication contract

- The injected verifier must validate the JWT signature using a fixed allowed algorithm and trusted issuer keys.
- The shared authenticator validates issuer, audience, subject, expiry, not-before and the RUNNER role allowlist.
- Client-supplied actor IDs and role fields are ignored; the authenticated principal is derived only from verified claims.
- The public `/health` liveness endpoint does not require an access token. The `/ready` endpoint returns only ready/not-ready status and fails closed when no readiness probe is configured.

## Still required before production

- A selected identity provider with a configured trusted JWKS URI, issuer, audience and key-rotation policy.
- Configured identity, pricing, distance and screening policies, pool lifecycle, migration orchestration and readiness checks.
- Private custody object storage, key management and malware/content validation.
- Pricing, distance, manifest-screening and notification provider implementations.
- Rate limiting, TLS termination, private binding, background workers, metrics, alerts, backup/restore and operational runbooks.
- Real-device, end-to-end, load, resilience and independent security testing.

See the [go-live checklist](../GO-LIVE.md). The production gate remains NOT APPROVED.
