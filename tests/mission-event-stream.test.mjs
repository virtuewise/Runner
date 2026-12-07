import test from "node:test";
import assert from "node:assert/strict";
import { createMissionEventStream } from "../src/api/mission-event-stream.ts";

const event = (sequence) => ({
  eventId: `event-${sequence}`,
  sequence,
  actorRole: "runner",
  eventType: "mission.status_changed",
  fromStatus: "assigned",
  toStatus: "runner_en_route",
  occurredAt: "2026-12-07T10:00:00.000Z",
});

test("mission event stream emits ordered SSE frames and respects demand-driven paging", async () => {
  const reads = [];
  const response = createMissionEventStream({
    afterSequence: 10,
    signal: new AbortController().signal,
    readPage: async (afterSequence, limit) => {
      reads.push({ afterSequence, limit });
      return { events: [event(11), event(12)], hasMore: false, nextCursor: 12 };
    },
    pollIntervalMs: 250,
    heartbeatIntervalMs: 1_000,
    maxDurationMs: 1_000,
  });

  assert.equal(response.headers.get("content-type"), "text/event-stream; charset=utf-8");
  assert.equal(response.headers.get("cache-control"), "no-cache, no-transform");
  const reader = response.body.getReader();
  const first = await reader.read();
  assert.match(new TextDecoder().decode(first.value), /id: 11\nevent: mission\ndata:/);
  assert.equal(reads.length, 1);
  const second = await reader.read();
  assert.match(new TextDecoder().decode(second.value), /id: 12\nevent: mission\ndata:/);
  assert.deepEqual(reads, [{ afterSequence: 10, limit: 100 }]);
  await reader.cancel();
});

test("mission event stream rejects non-monotonic event sequences", async () => {
  const response = createMissionEventStream({
    afterSequence: 4,
    signal: new AbortController().signal,
    readPage: async () => ({
      events: [event(4)], hasMore: false, nextCursor: 4,
    }),
    pollIntervalMs: 250,
    heartbeatIntervalMs: 1_000,
    maxDurationMs: 1_000,
  });
  const reader = response.body.getReader();
  await assert.rejects(reader.read(), /non-monotonic sequence/);
});

test("mission event stream closes promptly when its request is aborted", async () => {
  const abort = new AbortController();
  let reads = 0;
  const response = createMissionEventStream({
    afterSequence: 0,
    signal: abort.signal,
    readPage: async () => {
      reads += 1;
      return { events: [], hasMore: false, nextCursor: null };
    },
    pollIntervalMs: 250,
    heartbeatIntervalMs: 1_000,
    maxDurationMs: 1_000,
  });
  const reader = response.body.getReader();
  const pending = reader.read();
  await new Promise(resolve => setImmediate(resolve));
  abort.abort();
  const result = await pending;
  assert.equal(result.done, true);
  assert.equal(reads, 1);
});

test("mission event stream enforces a process-local connection ceiling", async () => {
  const streams = Array.from({ length: 100 }, () => createMissionEventStream({
    afterSequence: 0,
    signal: new AbortController().signal,
    readPage: async () => ({ events: [], hasMore: false, nextCursor: null }),
  }));
  const rejected = createMissionEventStream({
    afterSequence: 0,
    signal: new AbortController().signal,
    readPage: async () => ({ events: [], hasMore: false, nextCursor: null }),
  });
  assert.equal(rejected.status, 503);
  assert.equal(rejected.headers.get("retry-after"), "5");
  for (const stream of streams) await stream.body.cancel();
});
