import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migrationPath = new URL("../supabase/migrations/20261217000200_runner_credentials_and_eligibility.sql", import.meta.url);

test("Runner credentials keep verification evidence private and server-authored", async () => {
  const sql = await readFile(migrationPath, "utf8");
  assert.match(sql, /create table public\.runner_verification_documents/i);
  assert.match(sql, /storage_object_path text not null unique/i);
  assert.match(sql, /status text not null default 'pending'/i);
  assert.match(sql, /reviewed_by uuid references auth\.users/i);
  assert.match(sql, /create table public\.runner_qualifications/i);
  assert.match(sql, /valid_until timestamptz/i);
  assert.match(sql, /verified_by uuid references auth\.users/i);
});

test("vehicle, organization and service-area records have explicit verification states", async () => {
  const sql = await readFile(migrationPath, "utf8");
  assert.match(sql, /create table public\.runner_organizations/i);
  assert.match(sql, /create table public\.runner_organization_memberships/i);
  assert.match(sql, /create table public\.runner_vehicles/i);
  assert.match(sql, /create table public\.runner_service_areas/i);
  assert.match(sql, /status in \('pending','verified','suspended','revoked','expired'\)/i);
  assert.match(sql, /status in \('pending','approved','suspended','revoked'\)/i);
});

test("mission eligibility is fail-closed and callable only by the trusted API", async () => {
  const sql = await readFile(migrationPath, "utf8");
  assert.match(sql, /create or replace function public\.evaluate_runner_mission_eligibility/i);
  assert.match(sql, /identity_status <> 'verified'/i);
  assert.match(sql, /qualification_status <> 'qualified'/i);
  assert.match(sql, /REQUIRED_CAPABILITY_MISSING_OR_EXPIRED/);
  assert.match(sql, /JURISDICTION_NOT_APPROVED/);
  assert.match(sql, /SERVICE_AREA_NOT_APPROVED/);
  assert.match(sql, /FLEET_MEMBERSHIP_NOT_ACTIVE/);
  assert.match(sql, /revoke all on function public\.evaluate_runner_mission_eligibility[\s\S]*from public, anon, authenticated/i);
  assert.match(sql, /grant execute on function public\.evaluate_runner_mission_eligibility[\s\S]*to service_role/i);
});

test("credential tables are inaccessible to mobile roles and verification files stay private", async () => {
  const sql = await readFile(migrationPath, "utf8");
  assert.match(sql, /alter table public\.runner_verification_documents enable row level security/i);
  assert.match(sql, /revoke all on public\.runner_verification_documents[\s\S]*from anon, authenticated/i);
  assert.match(sql, /values \('runner-verification', 'runner-verification', false\)/i);
  assert.doesNotMatch(sql, /create policy .*runner-verification.*to authenticated/i);
});
