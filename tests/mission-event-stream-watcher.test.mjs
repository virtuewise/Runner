import test from "node:test";
import assert from "node:assert/strict";
import { createMissionEventStreamWatcher } from "../src/api/mission-event-stream-watcher.ts";

function until(predicate) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const check = () => {
      if (predicate()) resolve();
      else if (Date.now() - started > 1_000) reject(new Error("Timed out waiting for watcher"));
      else setTimeout(check, 5);
    };
    check();
  });
}

test("stream frames wake replay from the acknowledged cursor without acknowledging SSE IDs", async () => {
  let watcher;
  let acknowledged = 7;
  const opens = [];
  const received = [];
  const errors = [];
  const chunks = async function* (signal) {
    yield 'id: 8\nevent: mission\ndata: {"sequence":8}\n\n';
    await new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
  };
  watcher = createMissionEventStreamWatcher({
    acknowledgedSequence: () => acknowledged,
    open: async (cursor, signal) => {
      opens.push(cursor);
      return { chunks: chunks(signal) };
    },
    onEvent: sequence => {
      received.push(sequence);
      watcher.stop();
    },
    onError: error => errors.push(error),
  });
  watcher.start();
  await until(() => received.length === 1);
  assert.deepEqual(opens, [7]);
  assert.deepEqual(received, [8]);
  assert.equal(acknowledged, 7, "the replay/snapshot feed, not SSE, owns acknowledgement");
  assert.deepEqual(errors, []);
});

test("stream watcher rejects mismatched event IDs and payload sequences", async () => {
  let watcher;
  const errors = [];
  watcher = createMissionEventStreamWatcher({
    acknowledgedSequence: () => 2,
    open: async (_cursor, signal) => ({
      chunks: (async function* () {
        yield 'id: 4\nevent: mission\ndata: {"sequence":3}\n\n';
        await new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
      })(),
    }),
    onEvent: () => assert.fail("invalid event must not wake replay"),
    onError: error => {
      errors.push(error.message);
      watcher.stop();
    },
  });
  watcher.start();
  await until(() => errors.length === 1);
  assert.deepEqual(errors, ["MISSION_EVENT_STREAM_SEQUENCE_INVALID"]);
});

test("offline transition aborts the active stream and online transition reconnects from acknowledged cursor", async () => {
  let watcher;
  let opens = 0;
  let firstAborted = false;
  watcher = createMissionEventStreamWatcher({
    acknowledgedSequence: () => 11,
    open: async (_cursor, signal) => {
      opens += 1;
      if (opens === 1) signal.addEventListener("abort", () => { firstAborted = true; }, { once: true });
      return { chunks: (async function* () { await new Promise(resolve => signal.addEventListener("abort", resolve, { once: true })); })() };
    },
  });
  watcher.start();
  await until(() => opens === 1);
  watcher.setOnline(false);
  assert.equal(firstAborted, true);
  watcher.setOnline(true);
  await until(() => opens === 2);
  watcher.stop();
  assert.equal(opens, 2);
});
