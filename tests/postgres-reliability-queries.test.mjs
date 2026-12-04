import test from "node:test";
import assert from "node:assert/strict";
import { PostgresRunnerReliabilityQueries } from "../src/domain/mission/postgres-reliability-queries.ts";

test("PostgreSQL reliability query binds UTC range and maps event rows", async () => {
  let captured;
  const pool = { async query(sql, values) {
    captured = { sql, values };
    return { rows: [
      { event_id: "event-1", runner_id: "runner-a", event_type: "dispatch.offer_created",
        occurred_at: "2026-11-10T10:00:00.000Z", offer_id: "offer-1" },
      { event_id: "event-2", runner_id: "runner-a", event_type: "dispatch.offer_accepted",
        occurred_at: "2026-11-10T10:01:00.000Z", offer_id: "offer-1" },
    ] };
  } };
  const query = new PostgresRunnerReliabilityQueries(pool);
  const result = await query.getRunnerReliability({
    authenticatedRole: "dispatcher",
    windowStart: "2026-11-01T00:00:00.000Z",
    windowEnd: "2026-12-01T00:00:00.000Z",
  });
  assert.deepEqual(captured.values, ["2026-11-01T00:00:00.000Z", "2026-12-01T00:00:00.000Z"]);
  assert.match(captured.sql, /limit 50001/);
  assert.equal(result[0].offersReceived, 1);
  assert.equal(result[0].acceptanceRate, 1);
});

test("reliability query rejects unauthorized roles and windows over 90 days", async () => {
  const query = new PostgresRunnerReliabilityQueries({ async query() { throw new Error("must not query"); } });
  await assert.rejects(query.getRunnerReliability({
    authenticatedRole: "runner",
    windowStart: "2026-11-01T00:00:00.000Z",
    windowEnd: "2026-11-02T00:00:00.000Z",
  }), /Invalid or unauthorized/);
  await assert.rejects(query.getRunnerReliability({
    authenticatedRole: "dispatcher",
    windowStart: "2026-01-01T00:00:00.000Z",
    windowEnd: "2026-04-02T00:00:00.000Z",
  }), /Invalid or unauthorized/);
});


test("reliability query rejects truncated event windows instead of returning misleading metrics", async () => {
  const rows = Array.from({ length: 50001 }, (_, index) => ({
    event_id: String(index), runner_id: "runner-a", event_type: "dispatch.offer_created",
    occurred_at: "2026-11-10T10:00:00.000Z", offer_id: String(index),
  }));
  const query = new PostgresRunnerReliabilityQueries({ async query() { return { rows }; } });
  await assert.rejects(query.getRunnerReliability({
    authenticatedRole: "trust_operator",
    windowStart: "2026-11-01T00:00:00.000Z",
    windowEnd: "2026-12-01T00:00:00.000Z",
  }), /exceeds the event limit/);
});


test("reliability query reads issued offers from the offer table, not absent creation events", async () => {
  let sql = "";
  const query = new PostgresRunnerReliabilityQueries({ async query(statement) {
    sql = statement;
    return { rows: [
      { event_id: "offer-1", runner_id: "runner-a", event_type: "dispatch.offer_created",
        occurred_at: "2026-11-10T10:00:00.000Z", offer_id: "offer-1" },
    ] };
  } });
  const result = await query.getRunnerReliability({
    authenticatedRole: "dispatcher",
    windowStart: "2026-11-01T00:00:00.000Z",
    windowEnd: "2026-12-01T00:00:00.000Z",
  });
  assert.match(sql, /from public\.dispatch_offers o/);
  assert.equal(result[0].offersReceived, 1);
  assert.equal(result[0].offersAwaitingOutcome, 1);
});
