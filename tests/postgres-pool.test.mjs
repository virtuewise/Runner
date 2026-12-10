import test from "node:test";
import assert from "node:assert/strict";
import {
  createPostgresReadinessProbe,
  createRunnerPostgresPool,
} from "../src/server/postgres-pool.ts";

const onError = () => {};

test("PostgreSQL pool permits plaintext only for loopback development", async () => {
  const pool = createRunnerPostgresPool({
    connectionString: "postgresql://runner:local-only@localhost:5432/runner_dev",
    ssl: false,
    onError,
  });
  await pool.end();
  assert.throws(() => createRunnerPostgresPool({
    connectionString: "postgresql://runner:secret@db.example:5432/runner",
    ssl: false,
    onError,
  }), /require TLS/);
});

test("PostgreSQL pool enables verified TLS for remote connections by default", async () => {
  const pool = createRunnerPostgresPool({
    connectionString: "postgresql://runner:secret@db.example:5432/runner",
    onError,
  });
  await pool.end();
});

test("PostgreSQL pool permits proxy-terminated TLS only with explicit trusted-proxy opt-in", async () => {
  const pool = createRunnerPostgresPool({
    connectionString: "postgresql://runner:secret@hyperdrive.example:5432/runner",
    ssl: false,
    tlsTerminatedByTrustedProxy: true,
    keepAlive: false,
    onError,
  });
  await pool.end();

  assert.throws(() => createRunnerPostgresPool({
    connectionString: "postgresql://runner:secret@db.example:5432/runner",
    ssl: false,
    onError,
  }), /require TLS/);
  assert.throws(() => createRunnerPostgresPool({
    connectionString: "postgresql://runner:secret@hyperdrive.example:5432/runner",
    ssl: true,
    tlsTerminatedByTrustedProxy: true,
    onError,
  }), /terminated by the trusted proxy/);
});

test("PostgreSQL pool rejects ambiguous TLS URL parameters and unsafe bounds", () => {
  assert.throws(() => createRunnerPostgresPool({
    connectionString: "postgresql://runner:secret@db.example/runner?sslmode=disable",
    onError,
  }), /TLS with ssl and caCertificate/);
  assert.throws(() => createRunnerPostgresPool({
    connectionString: "postgresql://runner:secret@localhost/runner",
    statementTimeoutMs: 10_000,
    queryTimeoutMs: 5_000,
    onError,
  }), /queryTimeoutMs/);
  assert.throws(() => createRunnerPostgresPool({
    connectionString: "postgresql://runner:secret@localhost/runner",
    maxConnections: 100,
    onError,
  }), /maxConnections/);
});

test("PostgreSQL readiness probe returns only a boolean and reports failures to the host", async () => {
  const ready = createPostgresReadinessProbe({
    async query() {
      return { rows: [{ ready: 1 }] };
    },
  });
  assert.equal(await ready(), true);

  const errors = [];
  const unavailable = createPostgresReadinessProbe({
    async query() {
      throw new Error("private connection detail");
    },
  }, error => errors.push(error));
  assert.equal(await unavailable(), false);
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /private connection detail/);
});
