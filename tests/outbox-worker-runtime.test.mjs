import test from "node:test";
import assert from "node:assert/strict";
import { startOutboxWorker } from "../src/server/outbox-worker-runtime.ts";
import { processOutboxBatch } from "../src/domain/mission/outbox-worker.ts";

const policy = {
  batchSize: 5,
  leaseSeconds: 30,
  maxAttempts: 3,
  baseBackoffSeconds: 1,
  maxBackoffSeconds: 30,
};

const message = id => ({
  id,
  aggregateId: "mission-1",
  eventType: "mission.created",
  payload: { missionId: "mission-1" },
  attempts: 1,
  leaseToken: `lease-${id}`,
});

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(predicate, timeoutMs = 1_000) {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error("Timed out waiting for outbox worker");
    await sleep(5);
  }
}

test("outbox runtime serializes batches and reports batch results", async () => {
  let claimed = 0;
  let activePublishes = 0;
  let maximumConcurrentPublishes = 0;
  let published = 0;
  const results = [];
  const store = {
    async claimBatch() {
      claimed += 1;
      return [message(`message-${claimed}`)];
    },
    async markPublished() { return true; },
    async scheduleRetry() { return true; },
    async moveToDeadLetter() { return true; },
  };
  const worker = startOutboxWorker({
    store,
    policy,
    pollIntervalMs: 5,
    now: () => new Date(2_000_000).toISOString(),
    publisher: {
      async publish() {
        activePublishes += 1;
        maximumConcurrentPublishes = Math.max(maximumConcurrentPublishes, activePublishes);
        await sleep(15);
        activePublishes -= 1;
        published += 1;
      },
    },
    onBatch: result => results.push(result),
    onError: error => { throw error; },
  });

  await waitFor(() => published >= 3);
  await worker.stop();

  assert.equal(maximumConcurrentPublishes, 1);
  assert.ok(claimed >= 3);
  assert.ok(results.some(result => result.published === 1));
});

test("outbox runtime stop waits for the active publish to finish", async () => {
  let resolvePublish;
  let markPublished = 0;
  let publishStartedResolve;
  const publishStarted = new Promise(resolve => { publishStartedResolve = resolve; });
  const store = {
    async claimBatch() { return [message("message-stop")]; },
    async markPublished() { markPublished += 1; },
    async scheduleRetry() {},
    async moveToDeadLetter() {},
  };
  const worker = startOutboxWorker({
    store,
    policy,
    pollIntervalMs: 5,
    publisher: {
      publish() {
        publishStartedResolve();
        return new Promise(resolve => { resolvePublish = resolve; });
      },
    },
    onError: error => { throw error; },
  });

  await publishStarted;
  let stopped = false;
  const stopping = worker.stop().then(() => { stopped = true; });
  await sleep(10);
  assert.equal(stopped, false);
  resolvePublish();
  await stopping;
  assert.equal(markPublished, 1);
  assert.equal(stopped, true);
});

test("outbox runtime reports store failures and resumes polling", async () => {
  let claims = 0;
  const errors = [];
  const store = {
    async claimBatch() {
      claims += 1;
      if (claims === 1) throw new Error("temporary database failure");
      return [];
    },
    async markPublished() {},
    async scheduleRetry() {},
    async moveToDeadLetter() {},
  };
  const worker = startOutboxWorker({
    store,
    policy,
    pollIntervalMs: 5,
    publisher: { async publish() {} },
    onError: error => errors.push(error),
  });

  await waitFor(() => claims >= 2);
  await worker.stop();
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /temporary database failure/);
});

test("outbox worker does not acknowledge a message after its lease has been reclaimed", async () => {
  let markInput;
  const result = await processOutboxBatch({
    store: {
      async claimBatch() { return [message("stale-lease")]; },
      async markPublished(input) { markInput = input; return false; },
      async scheduleRetry() { return false; },
      async moveToDeadLetter() { return false; },
    },
    publisher: { async publish() {} },
    policy,
    now: new Date(2_000_000).toISOString(),
  });
  assert.equal(markInput.leaseToken, "lease-stale-lease");
  assert.equal(result.published, 0);
  assert.equal(result.leaseLost, 1);
});

test("outbox retries use stable bounded jitter and carry the active lease token", async () => {
  let retryInput;
  const result = await processOutboxBatch({
    store: {
      async claimBatch() { return [message("retry-jitter")]; },
      async markPublished() { return false; },
      async scheduleRetry(input) { retryInput = input; return true; },
      async moveToDeadLetter() { return false; },
    },
    publisher: { async publish() { throw new Error("provider unavailable"); } },
    policy,
    now: new Date(2_000_000).toISOString(),
  });
  const delay = (Date.parse(retryInput.availableAt) - 2_000_000) / 1000;
  assert.equal(retryInput.leaseToken, "lease-retry-jitter");
  assert.ok(delay >= 1 && delay <= policy.baseBackoffSeconds);
  assert.equal(result.retried, 1);
  assert.equal(result.leaseLost, 0);
});

test("outbox runtime rejects unsafe polling and retry policies before starting", () => {
  const options = {
    store: { async claimBatch() { return []; }, async markPublished() { return true; }, async scheduleRetry() { return true; }, async moveToDeadLetter() { return true; } },
    publisher: { async publish() {} },
    onError() {},
  };
  assert.throws(() => startOutboxWorker({ ...options, pollIntervalMs: 0 }), /pollIntervalMs/);
  assert.throws(() => startOutboxWorker({ ...options, policy: { ...policy, leaseSeconds: 1 } }), /outbox worker policy/);
});
