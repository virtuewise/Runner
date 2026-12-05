# Local Development Infrastructure

**Status:** Local-only development and integration-test environment. This is not a production deployment.

## Prerequisites

- Node.js 24 and npm
- Docker Engine
- Docker Compose v2

## Start the local database

Copy the example environment file and start PostgreSQL:

```bash
cp .env.example .env
docker compose up -d postgres
docker compose ps
```

The database listens only on the local loopback interface. The named volume
preserves the development database across container restarts. `DATABASE_SSL=false` is
valid only for this loopback development database; remote PostgreSQL connections
must use verified TLS.

## Install and validate

```bash
npm ci
npm test
npm run typecheck
```

Node.js loads the optional `.env` file for the test command. The PostgreSQL
integration test requires `DATABASE_URL`; it fails rather than silently
skipping when the database is unavailable.

The integration test accepts only the local `runner_dev` or CI `runner_test`
database. It creates a uniquely named `runner_integration_*` database, applies
every migration, exercises dispatch, custody, evidence, incident and outbox
behavior, then drops the temporary database. The configured base database is
not used as the test schema and is not wiped.

## Database lifecycle

```bash
docker compose logs -f postgres
docker compose down
```

- `docker compose down` stops the service and keeps the named data volume.
- `docker compose down -v` also deletes the local database volume. Use it only
  when you intentionally want to reset local data.
- If port 5432 is occupied, change `POSTGRES_PORT` in `.env` and update the
  port in `DATABASE_URL` to match.

The development password in `.env.example` is a local convenience, not a
production secret. Never reuse it outside a private development machine or
commit `.env`. Set `DATABASE_CA_PEM` only when a remote database requires a
private trusted CA certificate.

## CI parity

The Mission Engine workflow starts an ephemeral PostgreSQL 18.7 service, waits
for its health check, validates the Compose definition and runs the same full
test suite with a dedicated `runner_test` base database. CI does not depend on
a paid database service or a persistent external environment.

## Production boundary

This setup is only for local development and CI. Production PostgreSQL hosting,
private networking, managed secrets, backup policy, point-in-time recovery,
monitoring and restore exercises remain separate go-live decisions.
