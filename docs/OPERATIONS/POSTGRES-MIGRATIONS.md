# PostgreSQL Migration Runner

**Status:** Implemented migration executor and CLI; production database and release orchestration remain unconfigured.

## Run migrations

Set DATABASE_URL to the target PostgreSQL connection string, then run:
Run `npm run db:migrate`.

For a remote database, set DATABASE_SSL=true and provide DATABASE_CA_PEM when the provider uses a private CA. The CLI does not silently disable certificate verification. Plaintext connections must be explicitly selected with DATABASE_SSL=false and should be limited to local development.

The command loads sorted database/migrations/*.sql files and uses one PostgreSQL connection for the full migration run.

## Safety guarantees

- Acquires a PostgreSQL session advisory lock with a non-blocking attempt. If another deploy owns the lock, the command fails immediately instead of waiting indefinitely.
- Validates migration filenames and applies them in lexical timestamp order.
- Creates public.runner_schema_migrations as the migration history.
- Computes SHA-256 over each original migration file and stores the checksum with its applied record.
- Rejects edits to an already-applied migration and rejects a release that omits a migration already recorded in the database.
- Runs each migration's SQL and history insert in one transaction. The runner removes the checked-in outer BEGIN/COMMIT wrapper and owns the transaction boundary.
- Rolls back failed SQL and never records a failed migration as applied.
- Releases the advisory lock and database connection after success or failure.

## Release policy

Migrations are an explicit release step. Do not run schema migrations automatically when each API process starts: that couples availability to DDL permissions and creates unnecessary deployment races.

Run this command from a controlled CI/CD deployment job with a least-privilege migration database role. Review destructive changes separately, use expand/contract changes for rolling deployments, and take a verified backup before high-risk schema changes.

The runner does not provision PostgreSQL, create backups, validate application compatibility, or approve production releases.
