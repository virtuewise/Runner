import test from "node:test";
import assert from "node:assert/strict";
import { purgeExpiredRunnerLocations, validateRunnerLocationRetentionPolicy } from "../src/domain/mission/location-retention.ts";
import { startRunnerLocationRetentionWorker } from "../src/server/location-retention-worker-runtime.ts";

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(predicate, timeoutMs = 1_000) {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error("Timed out waiting for location retention worker");
    await sleep(5);
  }
}

test("expired location purge normalizes time and enforces a bounded batch", async () => {
  let input;
  const deleted = await purgeExpiredRunnerLocations({
    store: { async deleteExpiredSnapshots(value) { input = value; return 3; } },
    now: "2026-12-07T10:00:00+02:00",
    policy: { batchSize: 20 },
  });
  assert.equal(deleted, 3);
  assert.deepEqual(input, { now: "2026-12-07T08:00:00.000Z", limit: 20 });
  assert.throws(() => validateRunnerLocationRetentionPolicy({ batchSize: 1_001 }), /batchSize/);
  await assert.rejects(purgeExpiredRunnerLocations({
    store: { async deleteExpiredSnapshots() { return 0; } }, now: "not-a-time",
  }), /timestamp/);
});

test("retention worker serializes cleanup, reports deleted counts and drains on stop", async () => {
  let calls = 0;
  let active = 0;
  let maximumActive = 0;
  const batches = [];
  const worker = startRunnerLocationRetentionWorker({
    store: { async deleteExpiredSnapshots() {
      calls += 1;
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      await sleep(12);
      active -= 1;
      return 2;
    } },
    pollIntervalMs: 1_000,
    onBatch: count => batches.push(count),
    onError: error => { throw error; },
  });
  await waitFor(() => calls === 1);
  await worker.stop();
  assert.equal(maximumActive, 1);
  assert.deepEqual(batches, [2]);
});

test("retention worker reports failures and continues with a later bounded pass", async () => {
  let calls = 0;
  const errors = [];
  const worker = startRunnerLocationRetentionWorker({
    store: { async deleteExpiredSnapshots() {
      calls += 1;
      if (calls === 1) throw new Error("temporary database failure");
      return 0;
    } },
    pollIntervalMs: 1_000,
    onError: error => errors.push(error),
  });
  await waitFor(() => calls >= 2, 2_500);
  await worker.stop();
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /temporary database failure/);
});

test("retention worker rejects unsafe batch and polling configuration before starting", () => {
  const options = { store: { async deleteExpiredSnapshots() { return 0; } }, onError() {} };
  assert.throws(() => startRunnerLocationRetentionWorker({ ...options, pollIntervalMs: 999 }), /pollIntervalMs/);
  assert.throws(() => startRunnerLocationRetentionWorker({ ...options, policy: { batchSize: 0 } }), /batchSize/);
});
