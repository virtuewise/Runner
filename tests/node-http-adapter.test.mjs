import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createNodeHttpServer } from "../src/server/node-http-adapter.ts";
import { createMissionEventStream } from "../src/api/mission-event-stream.ts";

async function withServer(handler, options, run) {
  const server = createNodeHttpServer(handler, options);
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

test("Node HTTP adapter maps inbound requests to the configured Fetch origin", async () => {
  await withServer(async request => new Response(JSON.stringify({
    url: request.url,
    host: request.headers.get("host"),
    method: request.method,
    forwarded: request.headers.get("x-forwarded-for"),
    body: await request.text(),
  }), { headers: { "content-type": "application/json" } }), {
    publicOrigin: "http://localhost:3000",
  }, async baseUrl => {
    const response = await fetch(`${baseUrl}/v1/runner/location?fresh=true`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.10" },
      body: JSON.stringify({ latitude: -26.2, longitude: 28.0 }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      url: "http://localhost:3000/v1/runner/location?fresh=true",
      host: null,
      method: "POST",
      forwarded: null,
      body: JSON.stringify({ latitude: -26.2, longitude: 28.0 }),
    });
  });
});

test("Node HTTP adapter rejects non-HTTPS public origins outside loopback", () => {
  assert.throws(() => createNodeHttpServer(async () => new Response(), {
    publicOrigin: "http://api.runner.example",
  }), /HTTPS/);
  assert.throws(() => createNodeHttpServer(async () => new Response(), {
    publicOrigin: "https://api.runner.example/internal",
  }), /must not contain/);
});

test("Node HTTP adapter enforces the request body limit before calling the handler", async () => {
  let handlerCalls = 0;
  await withServer(async () => {
    handlerCalls += 1;
    return new Response("unexpected");
  }, {
    publicOrigin: "http://localhost:3000",
    maxBodyBytes: 4,
  }, async baseUrl => {
    const response = await fetch(`${baseUrl}/v1/missions`, {
      method: "POST",
      body: "12345",
    });
    assert.equal(response.status, 413);
    assert.deepEqual(await response.json(), { error: "PAYLOAD_TOO_LARGE" });
    assert.equal(handlerCalls, 0);
  });
});

test("Node HTTP adapter hides unexpected handler failures and reports them to the host logger", async () => {
  const logged = [];
  await withServer(async () => {
    throw new Error("private database connection detail");
  }, {
    publicOrigin: "http://localhost:3000",
    onError: error => logged.push(error),
  }, async baseUrl => {
    const response = await fetch(`${baseUrl}/v1/missions`);
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: "INTERNAL_ERROR" });
    assert.equal(logged.length, 1);
    assert.match(logged[0].message, /private database connection detail/);
  });
});

test("Node HTTP adapter streams Fetch responses and suppresses HEAD bodies", async () => {
  await withServer(async request => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("RUNNER "));
      controller.enqueue(new TextEncoder().encode(request.method));
      controller.close();
    },
  }), { headers: { "content-type": "text/plain" } }), {
    publicOrigin: "http://localhost:3000",
  }, async baseUrl => {
    const get = await fetch(`${baseUrl}/v1/health`);
    assert.equal(await get.text(), "RUNNER GET");
    const head = await fetch(`${baseUrl}/v1/health`, { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), "");
  });
});


test("Node HTTP adapter carries SSE frames and aborts the stream on client disconnect", async () => {
  await withServer(request => createMissionEventStream({
    afterSequence: 0,
    signal: request.signal,
    readPage: async afterSequence => ({
      events: afterSequence === 0 ? [{
        eventId: "event-1",
        sequence: 1,
        actorRole: "runner",
        eventType: "mission.status_changed",
        fromStatus: "assigned",
        toStatus: "runner_en_route",
        occurredAt: "2026-12-07T10:00:00.000Z",
      }] : [],
      hasMore: false,
      nextCursor: afterSequence === 0 ? 1 : null,
    }),
    pollIntervalMs: 250,
    heartbeatIntervalMs: 1_000,
    maxDurationMs: 1_000,
  }), {
    publicOrigin: "http://localhost:3000",
  }, async baseUrl => {
    const response = await fetch(`${baseUrl}/v1/missions/mission/events/stream`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "text/event-stream; charset=utf-8");
    const reader = response.body.getReader();
    const first = await reader.read();
    assert.match(new TextDecoder().decode(first.value), /id: 1\nevent: mission\ndata:/);
    await reader.cancel();
  });
});
