import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migrationPath = new URL("../supabase/migrations/20261208230000_runner_auth_default_requester_role.sql", import.meta.url);

test("new Runner identities receive only the least-privileged server-managed role", async () => {
  const sql = await readFile(migrationPath, "utf8");
  assert.match(sql, /raw_app_meta_data[\\s\\S]*jsonb_build_object\\('runner_role',\\s*'requester'\\)/i);
  assert.match(sql, /where not \\(coalesce\\(raw_app_meta_data,\\s*'\\{\\}'::jsonb\\)\\s*\\?\\s*'runner_role'\\)/i);
  assert.match(sql, /security definer\\s+set search_path = ''/i);
  assert.match(sql, /revoke all on function public\\.handle_new_runner_user\\(\\) from public, anon, authenticated/i);
  assert.doesNotMatch(sql, /raw_user_meta_data\\s*->>\\s*'runner_role'/i);
});
