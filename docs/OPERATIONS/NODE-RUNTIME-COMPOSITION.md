# Node Runtime Composition

**Status:** Implemented composition factory; production dependencies and deployment are not configured.

## Purpose

The Node runtime factory wires the existing mission, network-operations and custody handlers through one bearer authenticator, the explicit API router and the bounded Node HTTP adapter.

This removes host-side wiring drift: all three API groups use the same issuer/audience/claim validation and the same injected clock and ID factory.

## Host composition

```ts
import { Pool } from "pg";
import { createRunnerNodeServer } from "../../src/server/runner-node-runtime.ts";
import { createTrustedAccessTokenVerifier } from "./identity-provider.ts";
import { createProductionRepositories } from "./repositories.ts";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const repositories = createProductionRepositories(pool);
const server = createRunnerNodeServer(
  {
    accessTokenVerifier: createTrustedAccessTokenVerifier(),
    bearerAuthentication: {
      issuer: process.env.AUTH_ISSUER!,
      audience: process.env.AUTH_AUDIENCE!,
    },
    mission: repositories.missionApi,
    operations: repositories.operationsApi,
    custody: repositories.custodyApi,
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

The example shows the composition contract only. `createTrustedAccessTokenVerifier`, `createProductionRepositories` and `logger` are host implementations, not provided by this package. Never replace the verifier with a decoder that trusts unsigned JWT claims.

## Authentication contract

- The injected verifier must validate the JWT signature using a fixed allowed algorithm and trusted issuer keys.
- The shared authenticator validates issuer, audience, subject, expiry, not-before and the RUNNER role allowlist.
- Client-supplied actor IDs and role fields are ignored; the authenticated principal is derived only from verified claims.
- The public health endpoint does not require an access token and reveals no dependency or secret details.

## Still required before production

- A supported identity provider and key-rotation/JWKS implementation.
- Concrete PostgreSQL repositories, pool lifecycle, migration orchestration and readiness checks.
- Private custody object storage, key management and malware/content validation.
- Pricing, distance, manifest-screening and notification provider implementations.
- Rate limiting, TLS termination, private binding, background workers, metrics, alerts, backup/restore and operational runbooks.
- Real-device, end-to-end, load, resilience and independent security testing.

See the [go-live checklist](../GO-LIVE.md). The production gate remains NOT APPROVED.
