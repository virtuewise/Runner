import test from "node:test";
import assert from "node:assert/strict";
import { resolveRunnerNextActionState } from "../src/ui/operations/runner-next-action-state.ts";

const syncedAt = "2026-12-16T15:00:00.000Z";
const nowMs = Date.parse("2026-12-16T15:01:00.000Z");

const base = {
  hasAssignment: true,
  loadState: "ready",
  online: true,
  lastSyncedAt: syncedAt,
  nowMs,
};

test("next-action state is loading before the first authoritative response", () => {
  assert.equal(resolveRunnerNextActionState({ ...base, hasAssignment: false, loadState: "loading" }), "loading");
  assert.equal(resolveRunnerNextActionState({ ...base, hasAssignment: false, loadState: "idle" }), "loading");
});

test("next-action state is empty when the server confirms no assignment", () => {
  assert.equal(resolveRunnerNextActionState({ ...base, hasAssignment: false, loadState: "ready" }), "empty");
});

test("next-action state fails closed on an initial API error", () => {
  assert.equal(resolveRunnerNextActionState({ ...base, hasAssignment: false, loadState: "error" }), "error");
});

test("next-action state distinguishes live, stale, offline, disabled, and confirmed assignment states", () => {
  assert.equal(resolveRunnerNextActionState(base), "live");
  assert.equal(resolveRunnerNextActionState({ ...base, lastSyncedAt: "2026-12-16T14:57:00.000Z" }), "stale");
  assert.equal(resolveRunnerNextActionState({ ...base, online: false }), "offline");
  assert.equal(resolveRunnerNextActionState({ ...base, actionDisabled: true }), "disabled");
  assert.equal(resolveRunnerNextActionState({ ...base, serverConfirmed: true }), "confirmed");
});
