import test from "node:test";
import assert from "node:assert/strict";
import { createMissionTrackingFeed } from "../src/api/mission-tracking-feed.ts";

function snapshot(version, sequence = version) {
  return {
    missionId: "mission-1", status: "in_transit", version,
    createdAt: "2026-12-01T10:00:00.000Z", updatedAt: "2026-12-01T10:01:00.000Z",
    pickup: {}, destination: {}, legs: [],
    events: sequence < 0 ? [] : [{ sequence, type: "mission.updated", occurredAt: "2026-12-01T10:01:00.000Z" }],
  };
}

function scheduler() {
  let tasks = [];
  return {
    setTimer(callback, delay) { const task = { callback, delay, cancelled: false }; tasks.push(task); return task; },
    clearTimer(task) { task.cancelled = true; },
    runNext() { const task = tasks.find(item => !item.cancelled); if (!task) throw new Error("No scheduled task"); task.cancelled = true; task.callback(); },
    get pending() { return tasks.filter(item => !item.cancelled).length; },
    get nextDelay() { return tasks.find(item => !item.cancelled)?.delay ?? null; },
  };
}

test("feed publishes initial and same-version refreshes while ignoring stale snapshots", async () => {
  const clock = scheduler();
  const updates = [];
  const versions = [snapshot(1), snapshot(1), snapshot(0), snapshot(2)];
  const feed = createMissionTrackingFeed({
    missionId: "mission-1", read: async () => versions.shift(),
    onUpdate: value => updates.push(value.version), pollIntervalMs: 500,
    setTimer: clock.setTimer, clearTimer: clock.clearTimer,
  });
  feed.start();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(updates, [1]);
  clock.runNext();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(updates, [1, 1]);
  clock.runNext();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(updates, [1, 1]);
  clock.runNext();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(updates, [1, 1, 2]);
  feed.stop();
  assert.equal(clock.pending, 0);
});

test("feed pauses while offline and immediately polls after connectivity returns", async () => {
  const clock = scheduler();
  let reads = 0;
  const feed = createMissionTrackingFeed({
    missionId: "mission-1", read: async () => { reads += 1; return snapshot(reads); },
    onUpdate: () => undefined, pollIntervalMs: 500,
    setTimer: clock.setTimer, clearTimer: clock.clearTimer,
  });
  feed.start();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads, 1);
  feed.setOnline(false);
  assert.equal(clock.pending, 0);
  feed.setOnline(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads, 2);
  feed.stop();
});

test("feed retries failures with bounded exponential backoff", async () => {
  const clock = scheduler();
  let reads = 0;
  const errors = [];
  const feed = createMissionTrackingFeed({
    missionId: "mission-1", read: async () => { reads += 1; throw new Error("offline"); },
    onUpdate: () => undefined, onError: error => errors.push(error.message),
    pollIntervalMs: 500, maxBackoffMs: 2_000,
    setTimer: clock.setTimer, clearTimer: clock.clearTimer,
  });
  feed.start();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(clock.pending, 1);
  assert.equal(clock.nextDelay, 1_000);
  assert.equal(reads, 1);
  assert.deepEqual(errors, ["offline"]);
  feed.stop();
});

test("feed ignores an in-flight response after stop", async () => {
  let resolveRead;
  const updates = [];
  const feed = createMissionTrackingFeed({
    missionId: "mission-1",
    read: () => new Promise(resolve => { resolveRead = resolve; }),
    onUpdate: value => updates.push(value.version),
  });
  feed.start();
  feed.stop();
  resolveRead(snapshot(1));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(updates, []);
});


test("manual refresh replaces the scheduled poll and immediately reads a newer snapshot", async () => {
  const clock = scheduler();
  let reads = 0;
  const updates = [];
  const feed = createMissionTrackingFeed({
    missionId: "mission-1", read: async () => { reads += 1; return snapshot(reads); },
    onUpdate: value => updates.push(value.version), pollIntervalMs: 500,
    setTimer: clock.setTimer, clearTimer: clock.clearTimer,
  });
  feed.start();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(updates, [1]);
  assert.equal(clock.pending, 1);
  feed.refresh();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads, 2);
  assert.deepEqual(updates, [1, 2]);
  assert.equal(clock.pending, 1);
  feed.stop();
  assert.equal(clock.pending, 0);
});

test("feed times out stalled reads and resumes bounded polling", async () => {
  const clock = scheduler();
  const errors = [];
  const feed = createMissionTrackingFeed({
    missionId: "mission-1",
    read: () => new Promise(() => undefined),
    onUpdate: () => undefined,
    onError: error => errors.push(error.message),
    pollIntervalMs: 500,
    requestTimeoutMs: 750,
    maxBackoffMs: 2_000,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  feed.start();
  assert.equal(feed.state().inFlight, true);
  assert.equal(clock.nextDelay, 750);
  clock.runNext();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(errors, ["MISSION_TRACKING_REQUEST_TIMEOUT"]);
  assert.equal(feed.state().inFlight, false);
  assert.equal(clock.nextDelay, 1_000);
  feed.stop();
  assert.equal(clock.pending, 0);
});

test("a late response from a timed-out read cannot publish after timeout", async () => {
  const clock = scheduler();
  let resolveRead;
  const updates = [];
  const errors = [];
  const feed = createMissionTrackingFeed({
    missionId: "mission-1",
    read: () => new Promise(resolve => { resolveRead = resolve; }),
    onUpdate: value => updates.push(value.version),
    onError: error => errors.push(error.message),
    pollIntervalMs: 500,
    requestTimeoutMs: 750,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  feed.start();
  clock.runNext();
  await new Promise(resolve => setImmediate(resolve));
  resolveRead(snapshot(1));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(updates, []);
  assert.deepEqual(errors, ["MISSION_TRACKING_REQUEST_TIMEOUT"]);
  feed.stop();
});

test("a restarted feed is not blocked by a previous generation's stalled request", async () => {
  const clock = scheduler();
  let reads = 0;
  const updates = [];
  const feed = createMissionTrackingFeed({
    missionId: "mission-1",
    read: () => {
      reads += 1;
      return reads === 1 ? new Promise(() => undefined) : Promise.resolve(snapshot(2));
    },
    onUpdate: value => updates.push(value.version),
    pollIntervalMs: 500,
    requestTimeoutMs: 1_000,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  feed.start();
  feed.stop();
  feed.start();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads, 2);
  assert.deepEqual(updates, [2]);
  feed.stop();
});

test("feed rejects unsafe request timeout bounds", () => {
  assert.throws(() => createMissionTrackingFeed({
    missionId: "mission-1",
    read: async () => snapshot(1),
    onUpdate: () => undefined,
    requestTimeoutMs: 100,
  }), /Request timeout must be between/);
});


test("replay feed advances durable cursors, refreshes snapshots on events and drains full pages", async () => {
  const clock = scheduler();
  let currentTime = 1_000;
  const updates = [];
  const cursors = [];
  let reads = 0;
  let eventReads = 0;
  const pages = [
    { events: [], hasMore: false, nextCursor: null },
    { events: [{ sequence: 2 }, { sequence: 3 }], hasMore: true, nextCursor: 3 },
    { events: [{ sequence: 4 }], hasMore: false, nextCursor: 4 },
  ];
  const feed = createMissionTrackingFeed({
    missionId: "mission-1",
    read: async () => {
      reads += 1;
      return snapshot(reads === 1 ? 1 : 4, reads === 1 ? 1 : 4);
    },
    readEvents: async (_missionId, afterSequence) => {
      cursors.push(afterSequence);
      eventReads += 1;
      return pages.shift();
    },
    onUpdate: value => updates.push(value.version),
    pollIntervalMs: 500,
    snapshotRefreshIntervalMs: 2_000,
    now: () => currentTime,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  feed.start();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads, 1);
  assert.deepEqual(updates, [1]);
  assert.equal(feed.state().lastEventSequence, 1);

  clock.runNext();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(eventReads, 1);
  assert.equal(reads, 1, "no snapshot read when no events arrive before the refresh interval");

  clock.runNext();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads, 2);
  assert.deepEqual(updates, [1, 4]);
  assert.equal(feed.state().lastEventSequence, 3, "cursor stays at the end of the acknowledged page");
  assert.equal(clock.nextDelay, 0, "remaining replay pages are drained immediately");

  clock.runNext();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(cursors, [1, 1, 3]);
  assert.equal(reads, 3, "each acknowledged replay page refreshes the mission projection");
  assert.equal(feed.state().lastEventSequence, 4);
  feed.stop();
  assert.equal(clock.pending, 0);
});

test("replay feed periodically refreshes location snapshots when no mission events are emitted", async () => {
  const clock = scheduler();
  let currentTime = 1_000;
  let reads = 0;
  const feed = createMissionTrackingFeed({
    missionId: "mission-1",
    read: async () => snapshot(++reads),
    readEvents: async () => ({ events: [], hasMore: false, nextCursor: null }),
    onUpdate: () => undefined,
    pollIntervalMs: 500,
    snapshotRefreshIntervalMs: 2_000,
    now: () => currentTime,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  feed.start();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads, 1);
  clock.runNext();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads, 1);
  currentTime += 2_001;
  clock.runNext();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads, 2);
  feed.stop();
});

test("replay feed rejects non-monotonic server event cursors without advancing the checkpoint", async () => {
  const clock = scheduler();
  const errors = [];
  const feed = createMissionTrackingFeed({
    missionId: "mission-1",
    read: async () => snapshot(1, 1),
    readEvents: async () => ({ events: [{ sequence: 1 }], hasMore: false, nextCursor: 1 }),
    onUpdate: () => undefined,
    onError: error => errors.push(error.message),
    pollIntervalMs: 500,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  feed.start();
  await new Promise(resolve => setImmediate(resolve));
  clock.runNext();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(errors, ["MISSION_EVENT_REPLAY_SEQUENCE_INVALID"]);
  assert.equal(feed.state().lastEventSequence, 1);
  feed.stop();
});


test("replay cursor is committed only after the matching snapshot refresh succeeds", async () => {
  const clock = scheduler();
  let reads = 0;
  let eventReads = 0;
  const errors = [];
  const feed = createMissionTrackingFeed({
    missionId: "mission-1",
    read: async () => {
      reads += 1;
      if (reads === 2) throw new Error("snapshot unavailable");
      return snapshot(reads === 1 ? 1 : 2, reads === 1 ? 1 : 2);
    },
    readEvents: async (_missionId, afterSequence) => {
      eventReads += 1;
      assert.equal(afterSequence, 1);
      return { events: [{ sequence: 2 }], hasMore: false, nextCursor: 2 };
    },
    onUpdate: () => undefined,
    onError: error => errors.push(error.message),
    pollIntervalMs: 500,
    maxBackoffMs: 2_000,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  feed.start();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(feed.state().lastEventSequence, 1);
  clock.runNext();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(feed.state().lastEventSequence, 1);
  assert.deepEqual(errors, ["snapshot unavailable"]);
  clock.runNext();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(eventReads, 2, "failed snapshot retries from the last committed cursor");
  assert.equal(feed.state().lastEventSequence, 2);
  feed.stop();
});
