import test from "node:test";
import assert from "node:assert/strict";
import { parseRunnerRole } from "../src/mobile/supabase-auth.ts";

test("Runner role is read only from trusted Supabase app_metadata", () => {
  assert.equal(parseRunnerRole({ runner_role: "requester" }), "requester");
  assert.equal(parseRunnerRole({ runner_role: "runner" }), "runner");
  assert.equal(parseRunnerRole({ runner_role: "dispatcher" }), "dispatcher");
  assert.equal(parseRunnerRole({ runner_role: "trust_operator" }), "trust_operator");
  assert.equal(parseRunnerRole({ runner_role: "admin" }), null);
  assert.equal(parseRunnerRole({ user_metadata: { runner_role: "dispatcher" } }), null);
  assert.equal(parseRunnerRole(null), null);
});
