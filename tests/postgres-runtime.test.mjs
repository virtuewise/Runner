import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createRunnerPostgresRuntime } from "../src/server/postgres-runtime.ts";

const ACCESS_TOKEN = "runner-runtime-token-12345678901234567890";

function runtimePool() {
  let ended = false;
  const pool = {
    async query(sql) {
      if (String(sql).toLowerCase().includes("select 1 as ready")) {
        return { rows: [{ ready: 1 }], rowCount: 1 };
      }
      if (String(sql).toLowerCase().includes("runner_location_sharing")) {
        return { rows: [{ enabled: false }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    async connect() {
      return {
        async query() {
          return { rows: [], rowCount: 0 };
        },
        release() {},
      };
    },
    async end() {
      ended = true;
    },
    wasEnded() {
      return ended;
    },
  };
  return pool;
}

test("PostgreSQL runtime composes repositories, shared auth, readiness and graceful shutdown", async () => {
  const pool = runtimePool();
  const errors = [];
  const runtime = createRunnerPostgresRuntime({
    pool,
    accessTokenVerifier: {
      async verify() {
        return {
          sub: "runner-1",
          iss: "https://identity.runner.test",
          aud: "runner-api",
          exp: 3_000,
          role: "runner",
        };
      },
    },
    bearerAuthentication: {
      issuer: "https://identity.runner.test",
      audience: "runner-api",
      nowSeconds: () => 2_000,
    },
    mission: {
      pricingPolicy: () => ({}),
      estimateDistanceMetres: async () => 1_000,
      screenManifest: async () => true,
      pricingServiceActorId: "pricing-service",
    },
    custodyAuthorization: {
      async authorizeIssue() { return null; },
    },
    outboxPublisher: { async publish() {} },
    outboxPollIntervalMs: 5,
    now: () => new Date(2_000_000).toISOString(),
    createId: () => "runtime-request-id",
    onError: error => errors.push(error),
  }, {
    publicOrigin: "http://localhost:3000",
  });

  assert.ok(runtime.repositories.mission);
  assert.ok(runtime.repositories.execution);
  assert.ok(runtime.repositories.dispatch);
  assert.ok(runtime.repositories.custody);
  assert.ok(runtime.repositories.availability);
  assert.ok(runtime.repositories.incidents);
  assert.ok(runtime.repositories.operationsQueries);
  assert.ok(runtime.repositories.outbox);

  runtime.server.listen(0, "127.0.0.1");
  await once(runtime.server, "listening");
  const address = runtime.server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const ready = await fetch(`${baseUrl}/ready`);
  assert.equal(ready.status, 200);
  assert.deepEqual(await ready.json(), { status: "ready" });

  const locationSharing = await fetch(`${baseUrl}/v1/runner/location-sharing`, {
    headers: { authorization: `Bearer ${ACCESS_TOKEN}` },
  });
  assert.equal(locationSharing.status, 200);
  assert.deepEqual(await locationSharing.json(), {
    purpose: "active_mission",
    enabled: false,
  });

  await runtime.close();
  assert.equal(pool.wasEnded(), true);
  assert.deepEqual(errors, []);
  await runtime.close();
});
