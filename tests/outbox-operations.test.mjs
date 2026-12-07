import test from "node:test";
import assert from "node:assert/strict";
import { createOutboxOperationsHandlers } from "../src/api/outbox-operations-handlers.ts";
import { createPostgresOutboxOperationsStore } from "../src/domain/mission/postgres-outbox-operations.ts";

const id = "11111111-1111-4111-8111-111111111111";
const dispatcher = { actorId: "operator-1", role: "dispatcher" };
const trustOperator = { actorId: "operator-2", role: "trust_operator" };

function request(path, method = "GET", body) {
  return new Request("https://runner.test" + path, {
    method,
    ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });
}

test("dead-letter inspection requires an operational role and bounds pagination", async () => {
  const calls = [];
  const handlers = createOutboxOperationsHandlers({
    authenticate: async () => dispatcher,
    now: () => "2026-12-07T10:00:00.000Z",
    store: {
      async listDeadLetters(input) { calls.push(input); return []; },
      async getMetrics() { return { pending: 0, leased: 0, deadLettered: 0, published: 0,
        oldestPendingAgeSeconds: null, averageDeliveryLatencySeconds: null }; },
      async replayDeadLetter() { return "not_found"; },
    },
  });
  assert.equal((await handlers.deadLetters(request("/v1/operations/outbox/dead-letters?limit=101"))).status, 400);
  assert.equal((await handlers.deadLetters(request("/v1/operations/outbox/dead-letters?limit=25"))).status, 200);
  assert.deepEqual(calls, [{ limit: 25 }]);
});

test("dead-letter inspection rejects unauthenticated and non-operations principals", async () => {
  for (const principal of [null, { actorId: "runner-1", role: "runner" }]) {
    const handlers = createOutboxOperationsHandlers({
      authenticate: async () => principal,
      now: () => "2026-12-07T10:00:00.000Z",
      store: { async listDeadLetters() { throw new Error("must not query"); },
        async getMetrics() { throw new Error("must not query"); }, async replayDeadLetter() { throw new Error("must not replay"); } },
    });
    const response = await handlers.deadLetters(request("/v1/operations/outbox/dead-letters"));
    assert.equal(response.status, principal ? 403 : 401);
  }
});

test("dead-letter replay validates reason and idempotency and records authenticated operator", async () => {
  const replayCalls = [];
  const handlers = createOutboxOperationsHandlers({
    authenticate: async () => trustOperator,
    now: () => "2026-12-07T10:00:00.000Z",
    store: {
      async listDeadLetters() { return []; },
      async getMetrics() { return { pending: 0, leased: 0, deadLettered: 0, published: 0,
        oldestPendingAgeSeconds: null, averageDeliveryLatencySeconds: null }; },
      async replayDeadLetter(input) { replayCalls.push(input); return "replayed"; },
    },
  });
  assert.equal((await handlers.replay(request("/v1/operations/outbox/dead-letters/" + id + "/replay", "POST", {
    reason: "  ", idempotencyKey: "replay-1",
  }), id)).status, 400);
  const response = await handlers.replay(request("/v1/operations/outbox/dead-letters/" + id + "/replay", "POST", {
    reason: "Provider restored and duplicate checked", idempotencyKey: "replay-1",
  }), id);
  assert.equal(response.status, 200);
  assert.deepEqual(replayCalls, [{
    id, actorId: trustOperator.actorId, reason: "Provider restored and duplicate checked",
    idempotencyKey: "replay-1", now: "2026-12-07T10:00:00.000Z",
  }]);
});

test("PostgreSQL outbox operations list omits payload and maps aggregate metrics", async () => {
  const queries = [];
  const pool = {
    async query(sql, values) {
      queries.push({ sql, values });
      if (sql.includes("from public.transactional_outbox where dead_lettered_at")) return { rows: [{
        id, aggregate_id: "22222222-2222-4222-8222-222222222222", event_type: "mission.created",
        attempts: 8, last_error_code: "publisher_failed", dead_lettered_at: new Date("2026-12-07T09:00:00Z"),
        created_at: new Date("2026-12-07T08:00:00Z"),
      }] };
      return { rows: [{ pending: 4, leased: 1, dead_lettered: 2, published: 10,
        oldest_pending_age_seconds: "90", average_delivery_latency_seconds: "2.5" }] };
    },
    async connect() { throw new Error("not used"); },
  };
  const store = createPostgresOutboxOperationsStore(pool);
  const deadLetters = await store.listDeadLetters({ limit: 20 });
  const metrics = await store.getMetrics();
  assert.equal(deadLetters[0].attempts, 8);
  assert.equal(deadLetters[0].lastErrorCode, "publisher_failed");
  assert.equal(metrics.pending, 4);
  assert.equal(metrics.oldestPendingAgeSeconds, 90);
  assert.equal(metrics.averageDeliveryLatencySeconds, 2.5);
  assert.ok(queries.every(query => !/select .*payload/i.test(query.sql)));
});

test("PostgreSQL replay locks idempotency scope and commits audit with queue reset", async () => {
  const statements = [];
  const client = {
    async query(sql, values) {
      statements.push({ sql, values });
      if (sql.includes("select outbox_id")) return { rows: [] };
      if (sql.includes("update public.transactional_outbox")) return { rows: [{ id }] };
      return { rows: [] };
    },
    release() { statements.push({ sql: "release" }); },
  };
  const store = createPostgresOutboxOperationsStore({
    async query() { return { rows: [] }; },
    async connect() { return client; },
  });
  assert.equal(await store.replayDeadLetter({
    id, actorId: "operator-1", reason: "Provider restored", idempotencyKey: "key-1",
    now: "2026-12-07T10:00:00.000Z",
  }), "replayed");
  assert.ok(statements.some(item => item.sql.includes("pg_advisory_xact_lock")));
  assert.ok(statements.some(item => item.sql.includes("dead_lettered_at=null") && item.sql.includes("attempts=0")));
  assert.ok(statements.some(item => item.sql.includes("insert into public.outbox_replay_audit")));
  assert.equal(statements.at(-2).sql, "commit");
  assert.equal(statements.at(-1).sql, "release");
});
