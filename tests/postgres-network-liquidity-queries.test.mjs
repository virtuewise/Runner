import test from "node:test";
import assert from "node:assert/strict";
import { PostgresNetworkLiquidityQueries } from "../src/domain/mission/postgres-network-liquidity-queries.ts";

test("PostgreSQL liquidity query binds time horizon and returns aggregate country buckets", async () => {
  let captured;
  const query = new PostgresNetworkLiquidityQueries({ async query(sql, values) {
    captured = { sql, values };
    return { rows: [{
      country_code: "ZA", bucket_start: "2026-12-04T10:00:00.000Z",
      authorized_available_runners: "3", available_capacity_slots: "6", open_leg_demand: "4",
    }] };
  } });
  const result = await query.getNetworkLiquidity({
    authenticatedRole: "dispatcher", now: "2026-12-04T10:15:00.000Z", horizonHours: 12,
  });
  assert.deepEqual(captured.values, ["2026-12-04T10:15:00.000Z", 12]);
  assert.match(captured.sql, /generate_series/);
  assert.match(captured.sql, /at time zone 'UTC'/);
  assert.match(captured.sql, /rj.status = 'approved'/);
  assert.match(captured.sql, /count\(\*\) filter \(where free_slots > 0\)/);
  assert.match(captured.sql, /public\.runner_availability_windows/);
  assert.match(captured.sql, /public\.mission_legs/);
  assert.equal(result[0].authorizedAvailableRunners, 3);
  assert.equal(result[0].availableCapacitySlots, 6);
  assert.equal(result[0].openLegDemand, 4);
  assert.equal(result[0].status, "balanced");
});

test("liquidity query rejects unauthorized roles and horizons outside one week", async () => {
  const query = new PostgresNetworkLiquidityQueries({ async query() { throw new Error("must not query"); } });
  await assert.rejects(query.getNetworkLiquidity({
    authenticatedRole: "runner", now: "2026-12-04T10:00:00.000Z",
  }), /Invalid or unauthorized/);
  await assert.rejects(query.getNetworkLiquidity({
    authenticatedRole: "dispatcher", now: "2026-12-04T10:00:00.000Z", horizonHours: 169,
  }), /Invalid or unauthorized/);
});

test("liquidity query rejects excessive country-hour results instead of truncating", async () => {
  const rows = Array.from({ length: 42001 }, () => ({
    country_code: "ZA", bucket_start: "2026-12-04T10:00:00.000Z",
    authorized_available_runners: 0, available_capacity_slots: 0, open_leg_demand: 0,
  }));
  const query = new PostgresNetworkLiquidityQueries({ async query() { return { rows }; } });
  await assert.rejects(query.getNetworkLiquidity({
    authenticatedRole: "trust_operator", now: "2026-12-04T10:00:00.000Z", horizonHours: 168,
  }), /exceeds the reporting limit/);
});
