import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migrationPath = new URL("../supabase/migrations/20261208220000_runner_trigger_search_path_hardening.sql", import.meta.url);

test("append-only trigger functions pin search_path to pg_catalog", async () => {
  const sql = await readFile(migrationPath, "utf8");
  for (const name of [
    "reject_custody_evidence_mutation",
    "reject_mission_event_mutation",
    "reject_outbox_replay_audit_mutation",
  ]) {
    assert.match(sql, new RegExp(`alter\\s+function\\s+public\\.${name}\\(\\)\\s+set\\s+search_path\\s*=\\s*pg_catalog`, "i"));
  }
});
