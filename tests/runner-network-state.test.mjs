import test from "node:test";
import assert from "node:assert/strict";
import {
  isRunnerNetworkAvailable,
  isRunnerNetworkRecovery,
} from "../src/mobile/runner-network-state.ts";

test("network availability requires a connected interface and rejects explicit unreachable state", () => {
  assert.equal(isRunnerNetworkAvailable({ isConnected: false, isInternetReachable: true }), false);
  assert.equal(isRunnerNetworkAvailable({ isConnected: true, isInternetReachable: false }), false);
  assert.equal(isRunnerNetworkAvailable({ isConnected: true, isInternetReachable: null }), true);
  assert.equal(isRunnerNetworkAvailable({ isConnected: true, isInternetReachable: true }), true);
});

test("connectivity recovery fires on initial online state and offline-to-online transitions only", () => {
  assert.equal(isRunnerNetworkRecovery(null, true), true);
  assert.equal(isRunnerNetworkRecovery(false, true), true);
  assert.equal(isRunnerNetworkRecovery(true, true), false);
  assert.equal(isRunnerNetworkRecovery(true, false), false);
});
