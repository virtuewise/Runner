import test from "node:test";
import assert from "node:assert/strict";
import { startSupabaseRunnerPostgresProcess } from "../src/server/supabase-runner-postgres-process.ts";

function options(pool, overrides = {}) {
  return {
    pool,
    host: "127.0.0.1",
    port: 0,
    supabaseUrl: "https://yqztxlfqkmchhjksbkgh.supabase.co",
    audience: "authenticated",
    mission: {
      pricingPolicy: () => ({ version: "test-policy" }),
      estimateDistanceMetres: async () => 1_000,
      screenManifest: async () => true,
      pricingServiceActorId: "pricing-service",
    },
    outboxPublisher: { async publish() {} },
    http: { publicOrigin: "http://localhost:3000" },
    onError() {},
    installSignalHandlers: false,
    ...overrides,
  };
}

function fakePool() {
  let ended = false;
  return {
    async query(sql) {
      if (String(sql).toLowerCase().includes("select 1 as ready")) {
        return { rows: [{ ready: 1 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    async connect() {
      return { async query() { return { rows: [], rowCount: 0 }; }, release() {} };
    },
    async end() { ended = true; },
    wasEnded() { return ended; },
  };
}

test("Supabase process adapter wires the project issuer and starts the Runner API", async () => {
  const pool = fakePool();
  const runtime = await startSupabaseRunnerPostgresProcess(options(pool));
  try {
    assert.equal(runtime.server.listening, true);
    const address = runtime.server.address();
    assert.ok(address && typeof address !== "string");
    const response = await fetch(`http://127.0.0.1:${address.port}/ready`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: "ready" });
  } finally {
    await runtime.stop();
  }
  assert.equal(pool.wasEnded(), true);
});

test("Supabase process adapter closes its owned pool when identity configuration is invalid", async () => {
  const pool = fakePool();
  await assert.rejects(
    startSupabaseRunnerPostgresProcess(options(pool, { supabaseUrl: "http://identity.example.test" })),
    /SUPABASE_URL/,
  );
  assert.equal(pool.wasEnded(), true);
});
