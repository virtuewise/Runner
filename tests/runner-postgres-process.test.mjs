import test from "node:test";
import assert from "node:assert/strict";
import { startRunnerPostgresProcess } from "../src/server/runner-postgres-process.ts";

function fakePool(onConnect = () => {}, onQuery = () => {}) {
  let ended = false;
  let endCalls = 0;
  return {
    async query(sql) {
      onQuery(sql);
      if (String(sql).toLowerCase().includes("select 1 as ready")) {
        return { rows: [{ ready: 1 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    async connect() {
      onConnect();
      return {
        async query() {
          return { rows: [], rowCount: 0 };
        },
        release() {},
      };
    },
    async end() {
      ended = true;
      endCalls += 1;
    },
    wasEnded() { return ended; },
    endCalls() { return endCalls; },
  };
}

function options(pool, overrides = {}) {
  return {
    pool,
    host: "127.0.0.1",
    port: 0,
    accessTokenVerifier: {
      async verify() {
        return {
          sub: "runner-1",
          iss: "https://identity.runner.test",
          aud: "runner-api",
          exp: 3_000,
          app_metadata: { runner_role: "runner" },
        };
      },
    },
    bearerAuthentication: {
      issuer: "https://identity.runner.test",
      audience: "runner-api",
      nowSeconds: () => 2_000,
    },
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

test("PostgreSQL process starts HTTP before outbox polling and closes the shared pool after drain", async () => {
  let resolveClaim;
  const claimStarted = new Promise(resolve => { resolveClaim = resolve; });
  let resolveRetention;
  const retentionStarted = new Promise(resolve => { resolveRetention = resolve; });
  const pool = fakePool(() => resolveClaim(), sql => {
    if (String(sql).toLowerCase().includes("delete from public.runner_location_snapshots")) resolveRetention();
  });
  const errors = [];
  const runtime = await startRunnerPostgresProcess(options(pool, {
    onError: error => errors.push(error),
  }));

  assert.equal(runtime.server.listening, true);
  await Promise.all([claimStarted, retentionStarted]);
  assert.ok(runtime.composition.missionApi.repository);
  assert.ok(runtime.composition.operationsApi.executionRepository);
  assert.ok(runtime.composition.custodyApi.authorization);

  const address = runtime.server.address();
  assert.ok(address && typeof address !== "string");
  const response = await fetch(`http://127.0.0.1:${address.port}/ready`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "ready" });

  await Promise.all([runtime.stop(), runtime.stop()]);
  assert.equal(runtime.server.listening, false);
  assert.equal(pool.wasEnded(), true);
  assert.equal(pool.endCalls(), 1);
  assert.deepEqual(errors, []);
});

test("PostgreSQL process exposes provider health only to operational roles and gates readiness on required providers", async () => {
  const pool = fakePool();
  const runtime = await startRunnerPostgresProcess(options(pool, {
    providers: [{
      id: "notifications-primary",
      capability: "notifications",
      healthCheck: async () => "degraded",
    }, {
      id: "identity-primary",
      capability: "identity",
      healthCheck: async () => "ready",
    }],
    requiredProviderCapabilities: ["identity"],
    accessTokenVerifier: {
      async verify(token) {
        return {
          sub: "operator-1",
          iss: "https://identity.runner.test",
          aud: "runner-api",
          exp: 3_000,
          app_metadata: { runner_role: token.startsWith("dispatcher") ? "dispatcher" : "runner" },
        };
      },
    },
  }));
  const address = runtime.server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const anonymous = await fetch(`${baseUrl}/v1/operations/provider-health`);
  assert.equal(anonymous.status, 401);
  const runner = await fetch(`${baseUrl}/v1/operations/provider-health`, {
    headers: { authorization: "Bearer runner-test-token-12345678901234567890" },
  });
  assert.equal(runner.status, 403);
  const dispatcher = await fetch(`${baseUrl}/v1/operations/provider-health`, {
    headers: { authorization: "Bearer dispatcher-test-token-1234567890" },
  });
  assert.equal(dispatcher.status, 200);
  assert.deepEqual((await dispatcher.json()).providers.map(provider => provider.state), ["degraded", "ready"]);

  const ready = await fetch(`${baseUrl}/ready`);
  assert.equal(ready.status, 200, "optional provider degradation must not block readiness");

  const health = await runtime.providerHealthCheck();
  assert.equal(health.status, "degraded");
  assert.equal(health.providers[0].required, false);
  assert.equal(health.providers[1].required, true);

  await runtime.stop();
});

test("PostgreSQL process marks readiness unavailable when a required provider is unavailable", async () => {
  const pool = fakePool();
  const runtime = await startRunnerPostgresProcess(options(pool, {
    providers: [{
      id: "identity-primary",
      capability: "identity",
      healthCheck: async () => "unavailable",
    }],
    requiredProviderCapabilities: ["identity"],
  }));
  const address = runtime.server.address();
  assert.ok(address && typeof address !== "string");
  const response = await fetch(`http://127.0.0.1:${address.port}/ready`);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { status: "not_ready" });
  await runtime.stop();
});

test("PostgreSQL process releases HTTP and pool when outbox worker startup fails", async () => {
  const pool = fakePool();
  await assert.rejects(
    startRunnerPostgresProcess(options(pool, { outboxPollIntervalMs: 0 })),
    /pollIntervalMs must be an integer/,
  );
  assert.equal(pool.wasEnded(), true);
  assert.equal(pool.endCalls(), 1);
});


test("PostgreSQL process rejects unsafe location retention configuration and closes the owned pool", async () => {
  const pool = fakePool();
  await assert.rejects(
    startRunnerPostgresProcess(options(pool, { locationRetentionPollIntervalMs: 999 })),
    /location retention pollIntervalMs/,
  );
  assert.equal(pool.wasEnded(), true);
  assert.equal(pool.endCalls(), 1);
});
