import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { Pool } from "pg";
import { runRunnerMigrations } from "../src/server/postgres-migrations.ts";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("Migration refused: DATABASE_URL is required.");
  process.exitCode = 1;
} else {
  const directory = join(process.cwd(), "database", "migrations");
  const names = (await readdir(directory))
    .filter(name => name.endsWith(".sql"))
    .sort((left, right) => left.localeCompare(right));
  const migrations = await Promise.all(names.map(async name => ({
    name,
    sql: await readFile(join(directory, name), "utf8"),
  })));
  const pool = new Pool({
    connectionString,
    max: 1,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 1_000,
    statement_timeout: 30_000,
    query_timeout: 35_000,
    application_name: "runner-migrations",
    ssl: process.env.DATABASE_SSL === "true"
      ? { rejectUnauthorized: true, ...(process.env.DATABASE_CA_PEM ? { ca: process.env.DATABASE_CA_PEM } : {}) }
      : process.env.DATABASE_SSL === "false" ? false : undefined,
  });
  try {
    const result = await runRunnerMigrations(pool, migrations);
    console.info("Database migrations complete: " + result.applied.length + " applied, " + result.skipped.length + " already current.");
    for (const name of result.applied) console.info("Applied " + name);
  } catch {
    console.error("Database migration failed. No migration is marked successful unless its SQL transaction committed.");
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
