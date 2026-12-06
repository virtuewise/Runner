import test from "node:test";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { MigrationError, runRunnerMigrations } from "../src/server/postgres-migrations.ts";

const migrationA = {
  name: "202612050001_create_alpha.sql",
  sql: "-- alpha schema\nBEGIN;\nCREATE TABLE alpha (id integer);\nCOMMIT;\n",
};
const migrationB = {
  name: "202612050002_create_beta.sql",
  sql: "-- beta schema\nBEGIN;\nCREATE TABLE beta (id integer);\nCOMMIT;\n",
};
function checksum(sql) {
  return createHash("sha256").update(sql, "utf8").digest("hex");
}
function fakePool({ existing = [], failOn = null, lockAvailable = true, unlockFails = false } = {}) {
  const state = {
    history: new Map(existing.map(([name, hash]) => [name, hash])),
    calls: [],
    releases: 0,
    releaseError: undefined,
    inTransaction: false,
  };
  const client = {
    async query(sql, values = []) {
      state.calls.push({ sql: sql.trim(), values });
      const normalized = sql.trim();
      if (normalized.startsWith("SELECT pg_try_advisory_lock")) return { rows: [{ locked: lockAvailable }] };
      if (normalized.startsWith("SELECT pg_advisory_unlock")) {
        if (unlockFails) throw new Error("simulated advisory unlock failure");
        return { rows: [] };
      }
      if (normalized.startsWith("CREATE TABLE IF NOT EXISTS")) return { rows: [] };
      if (normalized.startsWith("SELECT name, checksum_sha256")) {
        return { rows: [...state.history].map(([name, checksum_sha256]) => ({ name, checksum_sha256 })) };
      }
      if (normalized === "BEGIN") { state.inTransaction = true; return { rows: [] }; }
      if (normalized === "COMMIT") { state.inTransaction = false; return { rows: [] }; }
      if (normalized === "ROLLBACK") { state.inTransaction = false; return { rows: [] }; }
      if (normalized.startsWith("INSERT INTO public.runner_schema_migrations")) {
        state.history.set(values[0], values[1]);
        return { rows: [] };
      }
      if (failOn && normalized.includes(failOn)) throw new Error("simulated DDL failure");
      return { rows: [] };
    },
    release(error) { state.releases += 1; state.releaseError = error; },
  };
  return { state, pool: { async connect() { return client; } } };
}
test("migrations apply in filename order and atomically record checksums", async () => {
  const { pool, state } = fakePool();
  const result = await runRunnerMigrations(pool, [migrationB, migrationA]);
  assert.deepEqual(result.applied, [migrationA.name, migrationB.name]);
  assert.deepEqual(result.skipped, []);
  assert.equal(state.history.get(migrationA.name), checksum(migrationA.sql));
  assert.equal(state.history.get(migrationB.name), checksum(migrationB.sql));
  assert.equal(state.calls.filter(call => call.sql === "BEGIN").length, 2);
  assert.equal(state.calls.filter(call => call.sql === "COMMIT").length, 2);
  assert.equal(state.calls.filter(call => call.sql.startsWith("SELECT pg_try_advisory_lock")).length, 1);
  assert.equal(state.calls.filter(call => call.sql.startsWith("SELECT pg_advisory_unlock")).length, 1);
  assert.equal(state.releases, 1);
});
test("re-running unchanged migrations is idempotent", async () => {
  const { pool, state } = fakePool({ existing: [[migrationA.name, checksum(migrationA.sql)]] });
  const result = await runRunnerMigrations(pool, [migrationA]);
  assert.deepEqual(result, { applied: [], skipped: [migrationA.name] });
  assert.equal(state.calls.some(call => call.sql === "BEGIN"), false);
});
test("applied migration checksum drift is rejected", async () => {
  const { pool } = fakePool({ existing: [[migrationA.name, "0".repeat(64)]] });
  await assert.rejects(runRunnerMigrations(pool, [migrationA]),
    error => error instanceof MigrationError && /Checksum mismatch/.test(error.message));
});
test("removed applied migration history is rejected", async () => {
  const { pool } = fakePool({ existing: [[migrationA.name, checksum(migrationA.sql)]] });
  await assert.rejects(runRunnerMigrations(pool, []),
    error => error instanceof MigrationError && /missing from the release/.test(error.message));
});
test("failed DDL rolls back and never records the migration", async () => {
  const { pool, state } = fakePool({ failOn: "CREATE TABLE beta" });
  await assert.rejects(runRunnerMigrations(pool, [migrationB]), /Failed to apply migration/);
  assert.equal(state.inTransaction, false);
  assert.equal(state.history.has(migrationB.name), false);
  assert.equal(state.calls.some(call => call.sql === "ROLLBACK"), true);
  assert.equal(state.releases, 1);
});
test("migration names and transaction wrappers are validated", async () => {
  const { pool } = fakePool();
  await assert.rejects(runRunnerMigrations(pool, [{ name: "bad.sql", sql: migrationA.sql }]), /Invalid migration filename/);
  await assert.rejects(runRunnerMigrations(pool, [{ ...migrationA, sql: "CREATE TABLE unsafe (id integer);" }]),
    /outer BEGIN and COMMIT/);
});

test("all checked-in PostgreSQL migrations have supported names and transaction wrappers", async () => {
  const directory = join(process.cwd(), "database", "migrations");
  const names = (await readdir(directory)).filter(name => name.endsWith(".sql")).sort();
  const migrations = await Promise.all(names.map(async name => ({
    name,
    sql: await readFile(join(directory, name), "utf8"),
  })));
  const { pool } = fakePool();
  const result = await runRunnerMigrations(pool, migrations);
  assert.equal(result.applied.length, names.length);
  assert.deepEqual(result.skipped, []);
});

test("migration lock contention fails fast and releases the database client", async () => {
  const { pool, state } = fakePool({ lockAvailable: false });
  await assert.rejects(
    runRunnerMigrations(pool, [migrationA]),
    error => error instanceof MigrationError && /Another migration process holds/.test(error.message),
  );
  assert.equal(state.calls.some(call => call.sql === "BEGIN"), false);
  assert.equal(state.calls.some(call => call.sql.startsWith("SELECT pg_advisory_unlock")), false);
  assert.equal(state.releases, 1);
});

test("a failed advisory unlock destroys the client instead of returning a locked session to the pool", async () => {
  const { pool, state } = fakePool({ unlockFails: true });
  await assert.rejects(runRunnerMigrations(pool, []), /simulated advisory unlock failure/);
  assert.equal(state.releases, 1);
  assert.match(state.releaseError.message, /simulated advisory unlock failure/);
});
