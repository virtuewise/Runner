import assert from "node:assert/strict";
import test from "node:test";
import { handleRunnerCloudflareFetch } from "../src/server/cloudflare-runner-api.ts";

function context() {
  const pending = [];
  return {
    pending,
    waitUntil(promise) {
      pending.push(promise);
    },
  };
}

test("Cloudflare liveness endpoint works without database or provider configuration", async () => {
  let initialized = false;
  const response = await handleRunnerCloudflareFetch(
    new Request("https://runner-api.example/health"),
    async () => {
      initialized = true;
      throw new Error("runtime must not initialize for liveness");
    },
    context(),
  );
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.status, "ok");
  assert.equal(initialized, false);
});

test("Cloudflare readiness fails closed when runtime configuration is missing", async () => {
  const response = await handleRunnerCloudflareFetch(
    new Request("https://runner-api.example/ready"),
    async () => { throw new Error("missing provider configuration"); },
    context(),
    () => {},
  );
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { status: "not_ready" });
});

test("Cloudflare free runtime disables long-lived SSE and preserves bounded event polling", async () => {
  let initialized = false;
  const response = await handleRunnerCloudflareFetch(
    new Request("https://runner-api.example/v1/missions/mission-1/events/stream"),
    async () => {
      initialized = true;
      throw new Error("SSE must not initialize the runtime");
    },
    context(),
  );
  assert.equal(response.status, 501);
  assert.equal(response.headers.get("retry-after"), "30");
  assert.deepEqual(await response.json(), { error: "EVENT_STREAMING_DISABLED_ON_FREE_RUNTIME" });
  assert.equal(initialized, false);
});

test("Cloudflare adapter rejects oversized request bodies before invoking the API", async () => {
  let initialized = false;
  const body = new Uint8Array(1_048_577);
  const response = await handleRunnerCloudflareFetch(
    new Request("https://runner-api.example/v1/missions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    }),
    async () => {
      initialized = true;
      throw new Error("oversized request must not initialize runtime");
    },
    context(),
  );
  assert.equal(response.status, 413);
  assert.deepEqual(await response.json(), { error: "PAYLOAD_TOO_LARGE" });
  assert.equal(initialized, false);
});

test("Cloudflare adapter strips untrusted forwarding headers and flushes outbox after writes", async () => {
  const ctx = context();
  let received;
  let flushed = 0;
  const response = await handleRunnerCloudflareFetch(
    new Request("https://runner-api.example/v1/missions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-host": "attacker.example",
        forwarded: "host=attacker.example",
      },
      body: JSON.stringify({ terms: {} }),
    }),
    async () => ({
      handler: async request => {
        received = request;
        return new Response(JSON.stringify({ accepted: true }), { status: 201 });
      },
      flushOutbox: async () => { flushed += 1; },
      runMaintenance: async () => {},
    }),
    ctx,
  );
  assert.equal(response.status, 201);
  assert.equal(received.headers.has("x-forwarded-host"), false);
  assert.equal(received.headers.has("forwarded"), false);
  assert.equal(ctx.pending.length, 1);
  await Promise.all(ctx.pending);
  assert.equal(flushed, 1);
});

test("Cloudflare adapter returns a generic internal error if the API handler throws", async () => {
  let disposed = 0;
  const response = await handleRunnerCloudflareFetch(
    new Request("https://runner-api.example/v1/missions", { method: "GET" }),
    async () => ({
      handler: async () => { throw new Error("private stack trace"); },
      flushOutbox: async () => {},
      runMaintenance: async () => {},
      dispose: async () => { disposed += 1; },
    }),
    context(),
    () => {},
  );
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: "INTERNAL_ERROR" });
  assert.equal(disposed, 1);
});

test("Cloudflare adapter disposes request-scoped runtime resources after GET and post-outbox writes", async () => {
  let getDisposed = 0;
  const getResponse = await handleRunnerCloudflareFetch(
    new Request("https://runner-api.example/v1/missions", { method: "GET" }),
    async () => ({
      handler: async () => new Response(JSON.stringify({ data: [] }), { status: 200 }),
      flushOutbox: async () => {},
      runMaintenance: async () => {},
      dispose: async () => { getDisposed += 1; },
    }),
    context(),
  );
  assert.equal(getResponse.status, 200);
  assert.equal(getDisposed, 1);

  const ctx = context();
  const order = [];
  let releaseFlush;
  const flushGate = new Promise(resolve => { releaseFlush = resolve; });
  const postResponse = await handleRunnerCloudflareFetch(
    new Request("https://runner-api.example/v1/missions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ terms: {} }),
    }),
    async () => ({
      handler: async () => {
        order.push("handler");
        return new Response(JSON.stringify({ accepted: true }), { status: 201 });
      },
      flushOutbox: async () => {
        await flushGate;
        order.push("flush");
      },
      runMaintenance: async () => {},
      dispose: async () => { order.push("dispose"); },
    }),
    ctx,
  );
  assert.equal(postResponse.status, 201);
  assert.deepEqual(order, ["handler"]);
  releaseFlush();
  await Promise.all(ctx.pending);
  assert.deepEqual(order, ["handler", "flush", "dispose"]);
});
