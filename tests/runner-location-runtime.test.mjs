import test from "node:test";
import assert from "node:assert/strict";
import { createRunnerLocationRuntime } from "../src/mobile/runner-location-runtime.ts";

function harness({ consent = true, permission = true, failLocationUpload = false } = {}) {
  let sharing = { purpose: "active_mission", enabled: consent };
  let permissionState = { granted: permission, canAskAgain: true };
  let uploadFails = failLocationUpload;
  let capture;
  let stopped = 0;
  const records = [];
  const postedLocations = [];
  const provider = {
    watch(onLocation) { capture = onLocation; return () => { stopped += 1; }; },
  };
  const outbox = {
    async append(location) { const record = { ...location, sequence: records.length + 1 }; records.push(record); return record; },
    async list(limit) { return records.slice(0, limit); },
    async remove(sequence) { const i = records.findIndex(x => x.sequence === sequence); if (i >= 0) records.splice(i, 1); },
    async clear() { records.length = 0; },
  };
  const session = {
    async get(path) {
      assert.equal(path, "/v1/runner/location-sharing");
      return sharing;
    },
    async post(path, body) {
      if (path === "/v1/runner/location-sharing") {
        sharing = { purpose: "active_mission", enabled: body.enabled };
        return sharing;
      }
      if (path === "/v1/runner/location") {
        if (uploadFails) throw new Error("network unavailable");
        postedLocations.push(body);
        return { status: "recorded" };
      }
      throw new Error(`Unexpected API path: ${path}`);
    },
  };
  const runtimePromise = createRunnerLocationRuntime({
    accountId: "runner-1",
    session,
    provider,
    openOutbox: async () => outbox,
    getPermission: async () => permissionState,
    requestPermission: async () => permissionState,
  });
  const fix = seconds => ({
    latitude: -26.2, longitude: 28.0, accuracyMetres: 10,
    capturedAt: new Date(Date.UTC(2026, 10, 30, 8, 0, seconds)).toISOString(),
  });
  return {
    runtimePromise, records, postedLocations, fix,
    setPermission(value) { permissionState = { granted: value, canAskAgain: !value }; },
    setUploadFails(value) { uploadFails = value; },
    emit(value) { capture(value); },
    get stopped() { return stopped; },
  };
}

test("runtime requires server consent and OS permission before capture", async () => {
  const h = harness({ consent: false });
  const runtime = await h.runtimePromise;
  assert.deepEqual(await runtime.start(), { status: "consent_required" });
  assert.equal((await runtime.state()).running, false);
});

test("runtime reports denied OS permission without silently prompting", async () => {
  const h = harness({ permission: false });
  const runtime = await h.runtimePromise;
  assert.deepEqual(await runtime.start(), { status: "permission_required", canAskAgain: true });
  assert.equal((await runtime.state()).running, false);
});

test("runtime enables server consent only after explicit OS permission request", async () => {
  const h = harness({ consent: false });
  const runtime = await h.runtimePromise;
  assert.deepEqual(await runtime.enableSharing(), { status: "started" });
  assert.equal((await runtime.state()).running, true);
});

test("runtime pauses on session loss and resumes with queued locations intact", async () => {
  const h = harness({ failLocationUpload: true });
  const runtime = await h.runtimePromise;
  assert.deepEqual(await runtime.start(), { status: "started" });
  h.emit(h.fix(0));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.records.length, 1);
  await runtime.pauseForSessionLoss();
  assert.equal(h.records.length, 1);
  assert.equal((await runtime.state()).running, false);
  h.setUploadFails(false);
  assert.deepEqual(await runtime.resumeAfterSessionRefresh(), { status: "started" });
  assert.equal(h.records.length, 0);
  assert.equal(h.postedLocations.length, 1);
});

test("runtime revokes locally before calling server consent endpoint", async () => {
  const h = harness({ failLocationUpload: true });
  const runtime = await h.runtimePromise;
  await runtime.start();
  h.emit(h.fix(0));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.records.length, 1);
  await runtime.disableSharing();
  assert.equal(h.records.length, 0);
  assert.equal((await runtime.state()).running, false);
});
