test("API session reports unauthorized responses without exposing token material", async () => {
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

  const response = await session.openEventStream("/v1/missions/mission-1/events/stream?after=4", controller.signal);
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

