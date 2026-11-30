import test from "node:test";
import assert from "node:assert/strict";
import { ForegroundRunnerLocationProvider } from "../src/mobile/runner-location-adapters.ts";

function createSdk(permission = true) {
  let callback; let errorCallback; let removed = 0;
  return {
    sdk: {
      async getForegroundPermissionsAsync() { return { granted: permission }; },
      async requestForegroundPermissionsAsync() { return { granted: permission, canAskAgain: !permission }; },
      async watchPositionAsync(options, onFix, onError) {
        callback = onFix; errorCallback = onError;
        assert.equal(options.timeInterval, 15_000);
        assert.equal(options.distanceInterval, 25);
        return { remove() { removed += 1; } };
      },
    },
    emit(fix) { callback(fix); },
    fail(reason) { errorCallback(reason); },
    get removed() { return removed; },
  };
}
const fix = (overrides = {}) => ({
  timestamp: Date.parse("2026-11-30T08:00:00.000Z"),
  coords: { latitude: -26.2, longitude: 28.0, accuracy: 12, heading: 90, speed: 2, ...overrides },
});

test("foreground provider forwards a valid fix with normalized optional sensor values", async () => {
  const h = createSdk(); const received = []; const errors = [];
  const stop = new ForegroundRunnerLocationProvider(h.sdk).watch(x => received.push(x), e => errors.push(e));
  await new Promise(resolve => setImmediate(resolve));
  h.emit(fix());
  assert.equal(received.length, 1);
  assert.equal(received[0].accuracyMetres, 12);
  assert.equal(received[0].headingDegrees, 90);
  assert.equal(received[0].speedMetresPerSecond, 2);
  assert.equal(errors.length, 0);
  stop(); assert.equal(h.removed, 1);
});

test("foreground provider refuses capture without an OS permission grant", async () => {
  const h = createSdk(false); const errors = [];
  new ForegroundRunnerLocationProvider(h.sdk).watch(() => assert.fail("must not capture"), e => errors.push(e));
  await new Promise(resolve => setImmediate(resolve));
  assert.match(String(errors[0]), /permission has not been granted/);
});

test("foreground provider drops fixes without a usable accuracy estimate", async () => {
  const h = createSdk(); const received = [];
  new ForegroundRunnerLocationProvider(h.sdk).watch(x => received.push(x), () => {});
  await new Promise(resolve => setImmediate(resolve));
  h.emit(fix({ accuracy: null }));
  h.emit(fix({ accuracy: 0 }));
  assert.equal(received.length, 0);
});

test("foreground provider safely removes a subscription created after stop", async () => {
  let resolveWatch;
  let removed = 0;
  const sdk = {
    async getForegroundPermissionsAsync() { return { granted: true }; },
    async requestForegroundPermissionsAsync() { return { granted: true, canAskAgain: true }; },
    watchPositionAsync() { return new Promise(resolve => { resolveWatch = resolve; }); },
  };
  const stop = new ForegroundRunnerLocationProvider(sdk).watch(() => {}, () => {});
  await new Promise(resolve => setImmediate(resolve));
  stop();
  resolveWatch({ remove() { removed += 1; } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(removed, 1);
});
