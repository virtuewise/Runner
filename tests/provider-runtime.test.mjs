import test from "node:test";
import assert from "node:assert/strict";
import { createProviderRegistry } from "../src/server/provider-runtime.ts";

const ready = async () => "ready";

test("provider registry reports configured required capabilities as ready", async () => {
  const registry = createProviderRegistry({
    providers: [
      { id: "identity-primary", capability: "identity", healthCheck: ready },
      { id: "pricing-primary", capability: "pricing", healthCheck: ready },
    ],
    requiredCapabilities: ["identity", "pricing"],
    now: () => "2026-12-07T10:00:00.000Z",
  });

  assert.deepEqual(await registry.checkHealth(), {
    status: "ready",
    checkedAt: "2026-12-07T10:00:00.000Z",
    providers: [
      { id: "identity-primary", capability: "identity", required: true, state: "ready" },
      { id: "pricing-primary", capability: "pricing", required: true, state: "ready" },
    ],
  });
});

test("provider registry rejects missing required capabilities and duplicate IDs", () => {
  assert.throws(() => createProviderRegistry({
    providers: [],
    requiredCapabilities: ["identity"],
  }), /Missing required provider capability: identity/);

  assert.throws(() => createProviderRegistry({
    providers: [
      { id: "identity-primary", capability: "identity", healthCheck: ready },
      { id: "identity-primary", capability: "pricing", healthCheck: ready },
    ],
    requiredCapabilities: [],
  }), /Duplicate provider ID/);
});

test("unhealthy required providers make the registry unavailable", async () => {
  const registry = createProviderRegistry({
    providers: [{
      id: "identity-primary",
      capability: "identity",
      healthCheck: async () => "degraded",
    }],
    requiredCapabilities: ["identity"],
  });

  const report = await registry.checkHealth();
  assert.equal(report.status, "unavailable");
  assert.equal(report.providers[0].state, "degraded");
});

test("unhealthy optional providers degrade but do not disable the registry", async () => {
  const registry = createProviderRegistry({
    providers: [
      { id: "identity-primary", capability: "identity", healthCheck: ready },
      {
        id: "notifications-primary",
        capability: "notifications",
        healthCheck: async () => "unavailable",
      },
    ],
    requiredCapabilities: ["identity"],
  });

  const report = await registry.checkHealth();
  assert.equal(report.status, "degraded");
  assert.equal(report.providers[0].required, true);
  assert.equal(report.providers[1].required, false);
});

test("provider health checks are bounded and receive an abort signal", async () => {
  let receivedSignal;
  const registry = createProviderRegistry({
    providers: [{
      id: "identity-primary",
      capability: "identity",
      healthCheck: signal => {
        receivedSignal = signal;
        return new Promise(() => {});
      },
    }],
    requiredCapabilities: ["identity"],
    probeTimeoutMs: 100,
  });

  const report = await registry.checkHealth();
  assert.equal(report.status, "unavailable");
  assert.equal(report.providers[0].state, "unavailable");
  assert.equal(receivedSignal.aborted, true);
});

test("provider errors are reduced to safe health state", async () => {
  const registry = createProviderRegistry({
    providers: [{
      id: "identity-primary",
      capability: "identity",
      healthCheck: async () => {
        throw new Error("credential=do-not-leak");
      },
    }],
    requiredCapabilities: ["identity"],
  });

  const report = await registry.checkHealth();
  assert.equal(report.status, "unavailable");
  assert.equal(JSON.stringify(report).includes("do-not-leak"), false);
});

test("provider registry validates timeout bounds and required capability uniqueness", () => {
  assert.throws(() => createProviderRegistry({
    providers: [{ id: "identity-primary", capability: "identity", healthCheck: ready }],
    requiredCapabilities: ["identity"],
    probeTimeoutMs: 99,
  }), /probeTimeoutMs/);

  assert.throws(() => createProviderRegistry({
    providers: [{ id: "identity-primary", capability: "identity", healthCheck: ready }],
    requiredCapabilities: ["identity", "identity"],
  }), /Duplicate required provider capability/);
});
