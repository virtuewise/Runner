import test from "node:test";
import assert from "node:assert/strict";
import { RunnerLocationSync } from "../src/api/runner-location-sync.ts";

function harness() {
  let onLocation; let onError; let stopped = 0; let nextSequence = 1;
  const records = []; const submitted = [];
  let submit = async location => { submitted.push(location); throw new Error("offline"); };
  const provider = { watch(location, error) { onLocation = location; onError = error; return () => { stopped += 1; }; } };
  const outbox = {
    async append(location) { const record = { ...location, sequence: nextSequence++ }; records.push(record); return record; },
    async list(limit) { return records.slice(0, limit); },
    async remove(sequence) { const i = records.findIndex(x => x.sequence === sequence); if (i >= 0) records.splice(i, 1); },
    async clear() { records.length = 0; },
  };
  const sync = new RunnerLocationSync(provider, outbox, { submitLocation: location => submit(location) });
  return { sync, records, submitted, get stopped() { return stopped; }, emit: x => onLocation(x), setSubmit: fn => { submit = fn; } };
}
const fix = (seconds, accuracyMetres = 10) => ({
  latitude: -26.2, longitude: 28.0, accuracyMetres,
  capturedAt: new Date(Date.UTC(2026, 10, 30, 8, 0, seconds)).toISOString(),
});


test("uploads each accepted foreground fix without waiting for a connectivity callback", async () => {
  const h = harness();
  h.setSubmit(async location => { h.submitted.push(location); return { status: "recorded" }; });
  await h.sync.start({ consentEnabled: true, sessionReady: true, minimumIntervalMs: 1 });
  h.emit(fix(0));
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.submitted.length, 1);
  assert.equal(h.records.length, 0);
  await h.sync.pause();
});

test("captures consented fixes and filters inaccurate or too-frequent samples", async () => {
  const h = harness(); await h.sync.start({ consentEnabled: true, sessionReady: true, minimumIntervalMs: 15_000 });
  h.emit(fix(0)); h.emit(fix(5)); h.emit(fix(16, 150)); h.emit(fix(20)); await new Promise(resolve => setImmediate(resolve)); await h.sync.state();
  assert.equal(h.records.length, 2); assert.deepEqual(h.records.map(x => x.sequence), [1, 2]);
  assert.equal((await h.sync.state()).running, true);
});
test("retries queued locations in order and preserves them after network failure", async () => {
  const h = harness(); await h.sync.start({ consentEnabled: true, sessionReady: true, minimumIntervalMs: 1 });
  h.emit(fix(0)); h.emit(fix(2)); await h.sync.state();
  h.setSubmit(async location => { h.submitted.push(location); if (location.sequence === 1) throw new Error("offline"); return { status: "recorded" }; });
  assert.equal(await h.sync.flush(), 0); assert.deepEqual(h.records.map(x => x.sequence), [1, 2]);
  h.setSubmit(async location => { h.submitted.push(location); return { status: "recorded" }; });
  assert.equal(await h.sync.flush(), 2); assert.equal(h.records.length, 0);
  assert.deepEqual(h.submitted.slice(-2).map(x => x.sequence), [1, 2]);
});
test("purges queued coordinates when consent is withdrawn", async () => {
  const h = harness(); await h.sync.start({ consentEnabled: true, sessionReady: true, minimumIntervalMs: 1 });
  h.emit(fix(0)); await h.sync.state(); assert.equal(h.records.length, 1);
  await h.sync.start({ consentEnabled: false, sessionReady: true });
  assert.equal(h.stopped, 1); assert.equal(h.records.length, 0); assert.equal((await h.sync.state()).running, false);
});
test("pauses without an authenticated session and preserves queued locations", async () => {
  const h = harness(); await h.sync.start({ consentEnabled: true, sessionReady: true, minimumIntervalMs: 1 });
  h.emit(fix(0)); await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.records.length, 1);
  await h.sync.start({ consentEnabled: true, sessionReady: false });
  assert.equal(h.records.length, 1); assert.equal((await h.sync.state()).running, false);
});
test("server-side consent withdrawal stops capture and clears the outbox", async () => {
  const h = harness(); await h.sync.start({ consentEnabled: true, sessionReady: true, minimumIntervalMs: 1 });
  h.emit(fix(0)); await h.sync.state(); h.setSubmit(async () => ({ status: "sharing_disabled" }));
  await h.sync.flush(); assert.equal(h.records.length, 0); assert.equal((await h.sync.state()).running, false);
});