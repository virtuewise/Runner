import { createHash } from "node:crypto";

export interface RunnerSqlMigration {
  readonly name: string;
  readonly sql: string;
}
export interface MigrationQueryResult {
  readonly rows: readonly Record<string, unknown>[];
}
export interface MigrationClient {
  query(sql: string, values?: unknown[]): Promise<MigrationQueryResult>;
  release(error?: Error | boolean): void;
}
export interface MigrationPool {
  connect(): Promise<MigrationClient>;
}
export interface MigrationRunResult {
  readonly applied: readonly string[];
  readonly skipped: readonly string[];
}
export class MigrationError extends Error {
  readonly migrationName: string | undefined;
  constructor(message: string, migrationName?: string) {
    super(message);
    this.name = "MigrationError";
    this.migrationName = migrationName;
  }
}
const LOCK_NAMESPACE = 1_381_256_786;
const LOCK_RESOURCE = 1_297_044_551;
const MIGRATION_NAME = /^\d{12}_[a-z0-9_]+\.sql$/;
function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
function validateMigrations(migrations: readonly RunnerSqlMigration[]): RunnerSqlMigration[] {
  const seen = new Set<string>();
  for (const migration of migrations) {
    if (!MIGRATION_NAME.test(migration.name)) throw new MigrationError("Invalid migration filename: " + migration.name);
    if (seen.has(migration.name)) throw new MigrationError("Duplicate migration filename: " + migration.name);
    if (typeof migration.sql !== "string" || migration.sql.trim().length === 0) {
      throw new MigrationError("Migration is empty: " + migration.name, migration.name);
    }
    seen.add(migration.name);
  }
  return [...migrations].sort((left, right) => left.name.localeCompare(right.name));
}
function migrationBody(sql: string): string {
  const beginStatements = sql.match(/^\s*BEGIN\s*;\s*$/gim) ?? [];
  const commitStatements = sql.match(/^\s*COMMIT\s*;\s*$/gim) ?? [];
  if (beginStatements.length !== 1 || commitStatements.length !== 1) {
    throw new MigrationError("Migration must have one outer BEGIN and COMMIT transaction wrapper");
  }
  const withoutBegin = sql.replace(/^\s*BEGIN\s*;\s*/im, "");
  return withoutBegin.replace(/\s*COMMIT\s*;\s*$/, "").trim();
}
/** Applies ordered SQL migrations under a session-level PostgreSQL advisory lock. */
export async function runRunnerMigrations(
  pool: MigrationPool,
  migrations: readonly RunnerSqlMigration[],
): Promise<MigrationRunResult> {
  const ordered = validateMigrations(migrations);
  const client = await pool.connect();
  let locked = false;
  let primaryFailure: unknown;
  let cleanupFailure: unknown;
  let releaseError: Error | undefined;
  let result: MigrationRunResult = { applied: [], skipped: [] };
  try {
    const lockResult = await client.query(
      "SELECT pg_try_advisory_lock($1, $2) AS locked",
      [LOCK_NAMESPACE, LOCK_RESOURCE],
    );
    if (lockResult.rows[0]?.locked !== true) {
      throw new MigrationError("Another migration process holds the PostgreSQL migration lock");
    }
    locked = true;
    await client.query(
      "CREATE TABLE IF NOT EXISTS public.runner_schema_migrations (" +
      "name text PRIMARY KEY, " +
      "checksum_sha256 char(64) NOT NULL CHECK (checksum_sha256 ~ '^[0-9a-f]{64}$'), " +
      "applied_at timestamptz NOT NULL DEFAULT now())",
    );
    const appliedRows = await client.query(
      "SELECT name, checksum_sha256 FROM public.runner_schema_migrations ORDER BY name",
    );
    const appliedByName = new Map<string, string>();
    for (const row of appliedRows.rows) {
      if (typeof row.name !== "string" || typeof row.checksum_sha256 !== "string") {
        throw new MigrationError("Migration history contains an invalid record");
      }
      appliedByName.set(row.name, row.checksum_sha256.trim());
    }
    const knownNames = new Set(ordered.map(migration => migration.name));
    for (const appliedName of appliedByName.keys()) {
      if (!knownNames.has(appliedName)) {
        throw new MigrationError("Applied migration is missing from the release: " + appliedName, appliedName);
      }
    }
    const applied: string[] = [];
    const skipped: string[] = [];
    for (const migration of ordered) {
      const checksum = sha256(migration.sql);
      const existingChecksum = appliedByName.get(migration.name);
      if (existingChecksum !== undefined) {
        if (existingChecksum !== checksum) {
          throw new MigrationError("Checksum mismatch for applied migration: " + migration.name, migration.name);
        }
        skipped.push(migration.name);
        continue;
      }
      const body = migrationBody(migration.sql);
      await client.query("BEGIN");
      try {
        await client.query(body);
        await client.query(
          "INSERT INTO public.runner_schema_migrations (name, checksum_sha256) VALUES ($1, $2)",
          [migration.name, checksum],
        );
        await client.query("COMMIT");
        applied.push(migration.name);
      } catch {
        await client.query("ROLLBACK").catch(() => undefined);
        throw new MigrationError("Failed to apply migration: " + migration.name, migration.name);
      }
    }
    result = { applied, skipped };
  } catch (error) {
    primaryFailure = error;
  }
  if (locked) {
    try {
      await client.query("SELECT pg_advisory_unlock($1, $2)", [LOCK_NAMESPACE, LOCK_RESOURCE]);
    } catch (error) {
      cleanupFailure = error;
      releaseError = error instanceof Error
        ? error
        : new Error("Failed to release PostgreSQL migration advisory lock");
    }
  }
  try {
    client.release(releaseError);
  } catch (error) {
    cleanupFailure ??= error;
  }
  if (primaryFailure !== undefined) throw primaryFailure;
  if (cleanupFailure !== undefined) throw cleanupFailure;
  return result;
}
