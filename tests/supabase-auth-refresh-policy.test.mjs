import test from "node:test";
import assert from "node:assert/strict";
import { shouldClearSupabaseRefreshToken } from "../src/mobile/supabase-auth-policy.ts";

test("only terminal Supabase auth responses clear a stored refresh token", () => {
  for (const status of [400, 401, 403]) {
    assert.equal(shouldClearSupabaseRefreshToken(status), true, `status ${status}`);
  }
});

test("transient and unexpected responses preserve the stored refresh token", () => {
  for (const status of [408, 429, 500, 502, 503, 504]) {
    assert.equal(shouldClearSupabaseRefreshToken(status), false, `status ${status}`);
  }
});
