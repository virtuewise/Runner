import assert from "node:assert/strict";
import test from "node:test";
import { createFetchEventStreamAdapter } from "../src/api/fetch-event-stream-adapter.ts";

function responseWithByteChunks(chunks) {
  return new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  }), {
    status: 200,
    headers: { "content-type": "text/event-stream; charset=utf-8" },
  });
}

test("fetch stream adapter decodes split UTF-8 bytes and preserves request controls", async () => {
  const controller = new AbortController();
  const requested = [];
  const bytes = new TextEncoder().encode("data: café ☕\\n\\n");
  const splitAt = bytes.findIndex((value, index) =>
    value >= 0xc3 && value <= 0xf4 && index > 0,
  ) + 1;
  const fetchImpl = async (input, init) => {
    requested.push({ input, init });
    return responseWithByteChunks([bytes.slice(0, splitAt), bytes.slice(splitAt)]);
  };
  const open = createFetchEventStreamAdapter(fetchImpl);
  const headers = new Headers({ authorization: "Bearer test", accept: "text/event-stream" });
  const url = new URL("https://api.runner.test/v1/missions/m1/events/stream");
  const response = await open(url, { headers, signal: controller.signal });
  const received = [];
  for await (const chunk of response.chunks) received.push(chunk);

  assert.equal(response.status, 200);
  assert.equal(received.join(""), "data: café ☕\\n\\n");
  assert.equal(requested.length, 1);
  assert.equal(requested[0].input, url);
  assert.equal(requested[0].init.headers, headers);
  assert.equal(requested[0].init.signal, controller.signal);
  assert.equal(requested[0].init.cache, "no-store");
  assert.equal(requested[0].init.method, "GET");
});

test("fetch stream adapter cancels the reader when the consumer stops early", async () => {
  let cancelled = false;
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("first"));
      controller.enqueue(new TextEncoder().encode("second"));
    },
    cancel() { cancelled = true; },
  });
  const open = createFetchEventStreamAdapter(async () => new Response(body, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  }));
  const response = await open(new URL("https://api.runner.test/v1/events"), {
    headers: new Headers(),
    signal: new AbortController().signal,
  });
  for await (const chunk of response.chunks) {
    assert.equal(chunk, "first");
    break;
  }
  assert.equal(cancelled, true);
});

test("fetch stream adapter closes error response bodies without buffering them", async () => {
  let cancelled = false;
  const body = new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode("busy")); },
    cancel() { cancelled = true; },
  });
  const open = createFetchEventStreamAdapter(async () => new Response(body, {
    status: 503,
    headers: { "retry-after": "5", "content-type": "application/json" },
  }));
  const response = await open(new URL("https://api.runner.test/v1/events"), {
    headers: new Headers(),
    signal: new AbortController().signal,
  });

  assert.equal(response.status, 503);
  assert.equal(new Headers(response.headers).get("retry-after"), "5");
  assert.equal(cancelled, true);
  const chunks = [];
  for await (const chunk of response.chunks) chunks.push(chunk);
  assert.deepEqual(chunks, []);
});
