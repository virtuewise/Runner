import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createRunnerNodeServer, createRunnerRequestHandler } from "../src/server/runner-node-runtime.ts";

const ACCESS_TOKEN = "runner-test-token-12345678901234567890";

function runtimeDependencies(overrides = {}) {
  return {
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
      repository: {},
      pricingPolicy: () => ({}),
      estimateDistanceMetres: async () => 1_000,
      screenManifest: async () => true,
      pricingServiceActorId: "pricing-service",
    },
    operations: {
      executionRepository: {},
      availabilityRepository: {
        async getLocationSharing() { return false; },
      },
      incidentRepository: {},
      queries: {
        async getRunnerAvailability() { return null; },
        async getRunnerOfferInbox() { return []; },
        async getMissionTracking() { return null; },
        async getDispatcherQueue() { return []; },
        async getIncidentQueue() { return []; },
      },
    },
    custody: {
      authorization: { async authorizeIssue() { return null; } },
      repository: {},
      crypto: {},
    },
    outboxOperations: {
      async listDeadLetters() { return []; },
      async getMetrics() { return { pending: 0, leased: 0, deadLettered: 0, published: 0,
        oldestPendingAgeSeconds: null, averageDeliveryLatencySeconds: null }; },
      async replayDeadLetter() { return "not_found"; },
    },
    now: () => new Date(2_000_000).toISOString(),
    createId: () => "test-request-id",
    ...overrides,
  };
}

async function withServer(dependencies, run) {
  const server = createRunnerNodeServer(dependencies, {
    publicOrigin: "http://localhost:3000",
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    const closed = new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
    });
    server.closeAllConnections();
    await closed;
  }
}

test("Node runtime composition exposes health without requiring an identity token", async () => {
  let verificationCalls = 0;
  const dependencies = runtimeDependencies({
    accessTokenVerifier: {
      async verify() {
        verificationCalls += 1;
        throw new Error("should not be called for health");
      },
    },
  });
  await withServer(dependencies, async baseUrl => {
    const response = await fetch(`${baseUrl}/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      data: { status: "ok" },
      requestId: "test-request-id",
    });
    assert.equal(verificationCalls, 0);
  });
});

test("Node runtime composition applies one verified bearer authenticator to operations routes", async () => {
  await withServer(runtimeDependencies(), async baseUrl => {
    const anonymous = await fetch(`${baseUrl}/v1/runner/location-sharing`);
    assert.equal(anonymous.status, 401);
    assert.deepEqual(await anonymous.json(), { error: "UNAUTHENTICATED" });

    const authenticated = await fetch(`${baseUrl}/v1/runner/location-sharing`, {
      headers: { authorization: `Bearer ${ACCESS_TOKEN}` },
    });
    assert.equal(authenticated.status, 200);
    assert.deepEqual(await authenticated.json(), {
      purpose: "active_mission",
      enabled: false,
    });
  });
});

test("Node runtime composition rejects claims outside the configured issuer and audience", async () => {
  const dependencies = runtimeDependencies({
    accessTokenVerifier: {
      async verify() {
        return {
          sub: "runner-1",
          iss: "https://attacker.invalid",
          aud: "other-api",
          exp: 3_000,
          role: "runner",
        };
      },
    },
  });
  await withServer(dependencies, async baseUrl => {
    const response = await fetch(`${baseUrl}/v1/runner/location-sharing`, {
      headers: { authorization: `Bearer ${ACCESS_TOKEN}` },
    });
    assert.equal(response.status, 401);
  });
});

test("Node runtime exposes non-sensitive readiness status", async () => {
  await withServer(runtimeDependencies({
    readinessCheck: async () => true,
  }), async baseUrl => {
    const ready = await fetch(`${baseUrl}/ready`);
    assert.equal(ready.status, 200);
    assert.deepEqual(await ready.json(), { status: "ready" });
  });

  await withServer(runtimeDependencies({
    readinessCheck: async () => {
      throw new Error("private database connection details");
    },
  }), async baseUrl => {
    const unavailable = await fetch(`${baseUrl}/ready`);
    assert.equal(unavailable.status, 503);
    assert.deepEqual(await unavailable.json(), { status: "not_ready" });
  });
});

test("shared Fetch handler can be mounted by non-Node serverless runtimes", async () => {
  const handler = createRunnerRequestHandler(runtimeDependencies({
    readinessCheck: async () => true,
  }), () => {});
  const response = await handler(new Request("https://runner-api.example/ready"));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "ready" });
});


test("Node runtime protects outbox inspection with dispatcher and trust-operator authorization", async () => {
  const dependencies = runtimeDependencies({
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
    outboxOperations: {
      async listDeadLetters() { return []; },
      async getMetrics() { return { pending: 3, leased: 1, deadLettered: 0, published: 8,
        oldestPendingAgeSeconds: 12, averageDeliveryLatencySeconds: 1.5 }; },
      async replayDeadLetter() { return "not_found"; },
    },
  });
  await withServer(dependencies, async baseUrl => {
    const anonymous = await fetch(`${baseUrl}/v1/operations/outbox/dead-letters`);
    assert.equal(anonymous.status, 401);
    const runner = await fetch(`${baseUrl}/v1/operations/outbox/dead-letters`, {
      headers: { authorization: `Bearer ${ACCESS_TOKEN}` },
    });
    assert.equal(runner.status, 403);
    const dispatcher = await fetch(`${baseUrl}/v1/operations/outbox/dead-letters`, {
      headers: { authorization: "Bearer dispatcher-test-token-1234567890" },
    });
    assert.equal(dispatcher.status, 200);
    assert.deepEqual((await dispatcher.json()).metrics, {
      pending: 3, leased: 1, deadLettered: 0, published: 8,
      oldestPendingAgeSeconds: 12, averageDeliveryLatencySeconds: 1.5,
    });
  });
});
