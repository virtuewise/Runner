# PostgreSQL Pool and Readiness

**Status:** Secure pool factory and readiness probe implemented. No production database is provisioned or connected.

## Pool defaults

`createRunnerPostgresPool` uses the node-postgres pool with:

- A maximum of 10 connections by default (configurable from 1 to 50).
- 5-second connection timeout and 30-second idle timeout.
- 15-second server-side statement timeout and 20-second client query timeout.
- TLS enabled by default for remote hosts, with certificate verification required.
- Plaintext connections allowed only for loopback development hosts.
- Optional explicit CA certificate in PEM format.
- An injected error callback; the module never logs connection strings or credentials.

TLS parameters embedded in the connection URL are rejected. Configure TLS through the typed options so the runtime cannot silently inherit ambiguous `sslmode` behavior.

## Readiness

`createPostgresReadinessProbe(pool)` executes `SELECT 1` and returns only a boolean. The Node runtime exposes that result at `GET /ready`:

- `200 { "status": "ready" }` when the database probe succeeds.
- `503 { "status": "not_ready" }` when it fails or no probe is configured.

The existing `GET /health` endpoint remains a liveness response and does not require PostgreSQL. Readiness never returns connection details, SQL errors or credentials.

## Environment

- Local Compose: `DATABASE_SSL=false` with the loopback-only database URL.
- Remote database: `DATABASE_SSL=true` or omit the setting to use the secure remote default.
- Private CA: set `DATABASE_CA_PEM` to the trusted PEM certificate when the remote database does not chain to the Node system trust store.

Do not set `DATABASE_SSL=false` for a remote hostname. The pool factory rejects that configuration.

## Lifecycle

The host owns the pool and must call `pool.end()` during graceful shutdown after the HTTP server and active workers have stopped. The readiness probe is intentionally lightweight; it does not replace migration verification, backup checks or end-to-end database tests.

## Production boundary

This module does not provision a database, run migrations, create repositories, configure secrets or deploy a service. A production host still needs private networking, a managed secrets source, migration orchestration, backup/restore, monitoring and incident procedures.

See the [PostgreSQL runtime composition guide](POSTGRES-RUNTIME-COMPOSITION.md) for the repository, API and worker composition around one shared pool.
