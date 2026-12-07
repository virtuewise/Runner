import test from "node:test";
import assert from "node:assert/strict";
import { PostgresRunnerLocationRetentionStore } from "../src/domain/mission/postgres-runner-location-retention.ts";

test("PostgreSQL location retention deletes only a bounded set of expired snapshots with row-level skip locking", async () => {
  let query;
  const store = new PostgresRunnerLocationRetentionStore({
    async query(sql, values) {
      query = { sql, values };
      return { rows: [{ runner_id: "runner-1" }, { runner_id: "runner-2" }], rowCount: 2 };
    },
  });
  const deleted = await store.deleteExpiredSnapshots({ now: "2026-12-07T08:00:00.000Z", limit: 25 });
  assert.equal(deleted, 2);
  assert.deepEqual(query.values, ["2026-12-07T08:00:00.000Z", 25]);
  assert.match(query.sql, /expires_at <= \$1::timestamptz/);
  assert.match(query.sql, /limit \$2\s+for update skip locked/i);
  assert.match(query.sql, /delete from public\.runner_location_snapshots/i);
  assert.match(query.sql, /returning snapshot\.runner_id/i);
});

test("PostgreSQL location retention falls back to returned row count when rowCount is null", async () => {
  const store = new PostgresRunnerLocationRetentionStore({
    async query() { return { rows: [{ runner_id: "runner-1" }], rowCount: null }; },
  });
  assert.equal(await store.deleteExpiredSnapshots({ now: "2026-12-07T08:00:00.000Z", limit: 1 }), 1);
});
