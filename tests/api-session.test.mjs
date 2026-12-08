import test from "node:test";
import assert from "node:assert/strict";
import { ApiSessionError, createApiSession } from "../src/api/api-session.ts";

test("API session injects a fresh bearer token and disables caching", async () => {
  let tokenCalls = 0;
  let captured;
  const session = createApiSession({
    baseUrl: "https://api.runner.test",
    async getAccessToken() { tokenCalls += 1; return "access-token"; },
    async fetchImpl(input, init) {
      captured = { input: String(input), init };
      return new Response(JSON.stringify({ ok: true }), {
        status: 200, headers: { "content-type": "application/json" },
      });
    },
  });
  assert.deepEqual(await session.get("/v1/runner/offers"), { ok: true });
  assert.equal(tokenCalls, 1);
  assert.equal(captured.init.headers.get("authorization"), "Bearer access-token");
  assert.equal(captured.init.cache, "no-store");
  await session.post("/v1/custody/challenges", { missionId: "m1" });
  assert.equal(tokenCalls, 2);
  assert.equal(captured.init.headers.get("content-type"), "application/json");
});

test("API session rejects insecure remote origins and path traversal", async () => {
  assert.throws(() => createApiSession({
    baseUrl: "http://api.runner.test", async getAccessToken() { return "x"; },
  }));
  const session = createApiSession({
    baseUrl: "https://api.runner.test",
    async getAccessToken() { return "x".repeat(24); },
    async fetchImpl() { throw new Error("fetch must not run"); },
  });
  await assert.rejects(() => session.get("/v1/../admin"), /escaped configured v1 origin/);
});

test("API session reports unauthorized responses without exposing token material", async () => {
  const session = createApiSession({
    baseUrl: "https://api.runner.test",
    async getAccessToken() { return "x".repeat(24); },
    async fetchImpl() {
      return new Response(JSON.stringify({ error: "UNAUTHENTICATED" }), { status: 401 });
    },
  });
  await assert.rejects(() => session.get("/v1/runner/offers"), error => {
    assert.ok(error instanceof ApiSessionError);
    assert.equal(error.status, 401);
    assert.equal(error.code, "UNAUTHENTICATED");
    return true;
  });
});

test("API session opens an authenticated, uncached event stream through the host adapter", async () => {
  const controller = new AbortController();
  let captured;
  const chunks = (async function* () {
    yield "event: mission\\n";
    yield "data: {}\\n\\n";
  })();
  const session = createApiSession({
    baseUrl: "https://api.runner.test",
    async getAccessToken() { return "fresh-stream-token"; },
    async openEventStream(input, init) {
      captured = { input: String(input), init };
      return {
        status: 200,
        headers: { "content-type": "text/event-stream; charset=utf-8" },
        chunks,
      };
    },
  });

  const response = await session.openEventStream(
    "/v1/missions/mission-1/events/stream?after=4", controller.signal,
  );
  assert.equal(captured.input, "https://api.runner.test/v1/missions/mission-1/events/stream?after=4");
  assert.equal(captured.init.headers.get("authorization"), "Bearer fresh-stream-token");
  assert.equal(captured.init.headers.get("accept"), "text/event-stream");
  assert.equal(captured.init.headers.get("cache-control"), "no-store");
  assert.equal(captured.init.signal, controller.signal);
  const received = [];
  for await (const chunk of response.chunks) received.push(chunk);
  assert.deepEqual(received, ["event: mission\\n", "data: {}\\n\\n"]);
});

test("API session refuses to imply streaming support when the host adapter is absent", async () => {
  const session = createApiSession({
    baseUrl: "https://api.runner.test",
    async getAccessToken() { return "x".repeat(24); },
  });
  await assert.rejects(
    () => session.openEventStream("/v1/missions/mission-1/events/stream", new AbortController().signal),
    error => error instanceof ApiSessionError &&
      error.status === 501 && error.code === "STREAMING_TRANSPORT_UNAVAILABLE",
  );
});

test("API session preserves bounded Retry-After guidance for saturated streams", async () => {
  const session = createApiSession({
    baseUrl: "https://api.runner.test",
    async getAccessToken() { return "x".repeat(24); },
    async openEventStream() {
      return {
        status: 503,
        headers: { "retry-after": "5", "content-type": "application/json" },
        chunks: (async function* () {})(),
      };
    },
  });
  await assert.rejects(
    () => session.openEventStream("/v1/missions/mission-1/events/stream", new AbortController().signal),
    error => error instanceof ApiSessionError &&
      error.status === 503 && error.retryAfterSeconds === 5 &&
      error.code === "EVENT_STREAM_HTTP_ERROR",
  );
});

test("API session rejects a non-SSE success response and escaped stream paths", async () => {
  let adapterCalls = 0;
  const session = createApiSession({
    baseUrl: "https://api.runner.test",
    async getAccessToken() { return "x".repeat(24); },
    async openEventStream() {
      adapterCalls += 1;
      return {
        status: 200,
        headers: { "content-type": "application/json" },
        chunks: (async function* () {})(),
      };
    },
  });
  await assert.rejects(
    () => session.openEventStream("/v1/../admin", new AbortController().signal),
    /escaped configured v1 origin/,
  );
  await assert.rejects(
    () => session.openEventStream("/v1/missions/mission-1/events/stream", new AbortController().signal),
    error => error instanceof ApiSessionError &&
      error.status === 502 && error.code === "EVENT_STREAM_CONTENT_TYPE_INVALID",
  );
  assert.equal(adapterCalls, 1);
});


test("API session sends a validated Last-Event-ID for SSE reconnection", async () => {
  let captured;
  const session = createApiSession({
    baseUrl: "https://api.runner.test",
    async getAccessToken() { return "stream-token"; },
    async openEventStream(input, init) {
      captured = { input: String(input), headers: init.headers };
      return {
        status: 200,
        headers: { "content-type": "text/event-stream" },
        chunks: (async function* () {})(),
      };
    },
  });
  await session.openEventStream(
    "/v1/missions/mission-1/events/stream?after=42",
    new AbortController().signal,
    "42",
  );
  assert.equal(captured.headers.get("last-event-id"), "42");
  assert.equal(captured.input, "https://api.runner.test/v1/missions/mission-1/events/stream?after=42");
  await assert.rejects(
    () => session.openEventStream(
      "/v1/missions/mission-1/events/stream",
      new AbortController().signal,
      "42\r\nAuthorization: forged",
    ),
    /Invalid Last-Event-ID header/,
  );
});

test("API session forwards idempotency and optimistic concurrency headers", async () => {
  let captured;
  const session = createApiSession({
    baseUrl: "https://api.runner.test",
    async getAccessToken() { return "fresh-token"; },
    async fetchImpl(input, init) {
      captured = { input: String(input), init };
      return new Response(JSON.stringify({ data: { id: "mission-1" } }), {
        status: 200, headers: { "content-type": "application/json" },
      });
    },
  });
  await session.post("/v1/missions/mission-1/quote", {}, {
    "Idempotency-Key": "quote-mission-key-0001",
    "If-Match": '"4"',
  });
  assert.equal(captured.init.headers.get("idempotency-key"), "quote-mission-key-0001");
  assert.equal(captured.init.headers.get("if-match"), '"4"');
});

test("API session extracts structured server error codes", async () => {
  const session = createApiSession({
    baseUrl: "https://api.runner.test",
    async getAccessToken() { return "fresh-token"; },
    async fetchImpl() {
      return new Response(JSON.stringify({ error: { code: "MANIFEST_SCREENING_REQUIRED", message: "Screening unavailable" } }), { status: 422 });
    },
  });
  await assert.rejects(() => session.post("/v1/missions", { terms: {} }), error => {
    assert.ok(error instanceof ApiSessionError);
    assert.equal(error.status, 422);
    assert.equal(error.code, "MANIFEST_SCREENING_REQUIRED");
    return true;
  });
});
