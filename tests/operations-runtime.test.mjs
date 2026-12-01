import test from "node:test";
import assert from "node:assert/strict";
import {
  clearRunnerOperationsSession,
  configureRunnerOperationsSession,
  getRunnerLocationRuntime,
  notifyRunnerConnectivityRestored,
  pauseRunnerLocationRuntimeForAppBackground,
  resumeRunnerLocationRuntime,
  getRunnerOperationsClient,
  hasRunnerOperationsSession,
  subscribeRunnerOperationsSession,
} from "../src/api/operations-runtime.ts";

test("operations runtime publishes an authenticated session and exposes its typed client", async () => {
  clearRunnerOperationsSession();
  let notifications = 0;
  const unsubscribe = subscribeRunnerOperationsSession(() => { notifications += 1; });
  const session = {
    async get(path) {
      assert.equal(path, "/v1/runner/offers");
      return { offers: [] };
    },
    async post() { return {}; },
  };

  configureRunnerOperationsSession(session);
  assert.equal(hasRunnerOperationsSession(), true);
  assert.equal(notifications, 1);
  assert.deepEqual(await getRunnerOperationsClient().getOffers(), []);
  assert.equal(getRunnerLocationRuntime(), null);
  assert.equal(await notifyRunnerConnectivityRestored(), 0);
  await pauseRunnerLocationRuntimeForAppBackground();
  await resumeRunnerLocationRuntime();
  unsubscribe();
  clearRunnerOperationsSession();
  assert.equal(hasRunnerOperationsSession(), false);
  assert.equal(getRunnerOperationsClient(), null);
  assert.equal(notifications, 1);
});

test("operations runtime notifies subscribers when a session is cleared", () => {
  clearRunnerOperationsSession();
  let notifications = 0;
  const unsubscribe = subscribeRunnerOperationsSession(() => { notifications += 1; });
  configureRunnerOperationsSession({
    async get() { return {}; },
    async post() { return {}; },
  });
  clearRunnerOperationsSession();
  assert.equal(notifications, 2);
  unsubscribe();
});
