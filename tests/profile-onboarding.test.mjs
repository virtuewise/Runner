import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migrationPath = new URL("../supabase/migrations/20261216200000_runner_profile_onboarding_and_storage.sql", import.meta.url);
const servicePath = new URL("../src/mobile/runner-profile.ts", import.meta.url);

 test("profile onboarding keeps requested agendas separate from trusted operational roles", async () => {
  const sql = await readFile(migrationPath, "utf8");
  assert.match(sql, /runner_role_requests/);
  assert.match(sql, /requested_role text not null check \(requested_role in \('runner', 'requester', 'dispatcher', 'trust_operator'\)\)/);
  assert.match(sql, /raw_app_meta_data.*jsonb_build_object\('runner_role', 'requester'\)/s);
  assert.match(sql, /raw_user_meta_data ->> 'runner_agenda'/);
  assert.doesNotMatch(sql, /raw_user_meta_data\s*->>\s*'runner_role'/i);
});

test("profile schema validates phone and object preferences", async () => {
  const sql = await readFile(migrationPath, "utf8");
  assert.match(sql, /add column if not exists phone text/);
  assert.match(sql, /add column if not exists preferences jsonb not null default '\{\}'::jsonb/);
  assert.match(sql, /profiles_phone_length/);
  assert.match(sql, /jsonb_typeof\(preferences\) = 'object'/);
});

test("avatar storage is private and folder-bound to the authenticated user", async () => {
  const sql = await readFile(migrationPath, "utf8");
  assert.match(sql, /values \('runner-avatars', 'runner-avatars', false\)/);
  assert.match(sql, /storage\.foldername\(name\)\)\[1\] = \(select auth\.uid\(\)::text\)/);
  assert.match(sql, /runner_avatar_insert_own/);
  assert.match(sql, /runner_avatar_delete_own/);
});

test("client profile service never accepts a client-selected operational role", async () => {
  const source = await readFile(servicePath, "utf8");
  assert.match(source, /requestRunnerAgenda/);
  assert.match(source, /roleRequest/);
  assert.match(source, /avatar_url/);
  assert.doesNotMatch(source, /raw_app_meta_data/);
  assert.doesNotMatch(source, /runner_role\s*:/);
});
