import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { createRunnerPostgresPool } from "../src/server/postgres-pool.ts";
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
  const pool = createRunnerPostgresPool({
    connectionString,
    ssl: process.env.DATABASE_SSL === undefined
      ? undefined
      : process.env.DATABASE_SSL === "true",
    caCertificate: process.env.DATABASE_CA_PEM || undefined,
    maxConnections: 1,
    applicationName: "runner-migrations",
    onError: error => console.error("PostgreSQL migration pool error:", error.message),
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
