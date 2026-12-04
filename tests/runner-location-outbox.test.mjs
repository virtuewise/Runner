import test from "node:test";
import assert from "node:assert/strict";
import { SqliteRunnerLocationOutbox } from "../src/mobile/runner-location-adapters.ts";

class MemorySqlite {
  activeAccount = null;
  counters = new Map();
  records = new Map();
  async execAsync() {}
  async withExclusiveTransactionAsync(task) { await task(this); }
  async runAsync(sql, ...params) {
    if (sql.startsWith("DELETE FROM runner_location_outbox WHERE account_id = ? AND sequence = ?")) {
      this.records.delete(`${params[0]}:${params[1]}`);
    } else if (sql.startsWith("DELETE FROM runner_location_outbox WHERE account_id = ?")) {
      for (const [key, value] of this.records) if (value.accountId === params[0]) this.records.delete(key);
    } else if (sql.startsWith("DELETE FROM runner_location_outbox")) {
      this.records.clear();
    } else if (sql.startsWith("INSERT INTO runner_location_active_account")) {
      this.activeAccount = params[0];
    } else if (sql.startsWith("INSERT INTO runner_location_counters")) {
      if (!this.counters.has(params[0])) this.counters.set(params[0], 0);
    } else if (sql.startsWith("UPDATE runner_location_counters")) {
      this.counters.set(params[1], params[0]);
    } else if (sql.startsWith("INSERT INTO runner_location_outbox")) {
      this.records.set(`${params[0]}:${params[1]}`, {
        accountId: params[0], sequence: params[1], payload_json: params[2],
      });
    } else {
      throw new Error(`Unexpected SQL write: ${sql}`);
    }
  }
  async getFirstAsync(sql, ...params) {
    if (sql.includes("FROM runner_location_active_account")) return this.activeAccount ? { account_id: this.activeAccount } : null;
    if (sql.includes("COUNT(*)")) return { count: [...this.records.values()].filter(x => x.accountId === params[0]).length };
    if (sql.includes("FROM runner_location_counters")) {
      const value = this.counters.get(params[0]);
      return value === undefined ? null : { last_sequence: value };
    }
    throw new Error(`Unexpected SQL query: ${sql}`);
  }
  async getAllAsync(sql, ...params) {
    return [...this.records.values()]
      .filter(x => x.accountId === params[0])
      .sort((a, b) => a.sequence - b.sequence)
      .slice(0, params[1]);
  }
}
const fix = seconds => ({
  latitude: -26.2, longitude: 28.0, accuracyMetres: 10,
  capturedAt: new Date(Date.UTC(2026, 10, 30, 8, 0, seconds)).toISOString(),
});

test("SQLite outbox allocates ordered sequence numbers and preserves counter after clear", async () => {
  const database = new MemorySqlite();
  const outbox = new SqliteRunnerLocationOutbox(database, "runner-a");
  assert.equal((await outbox.append(fix(0))).sequence, 1);
  assert.equal((await outbox.append(fix(1))).sequence, 2);
  assert.deepEqual((await outbox.list(10)).map(x => x.sequence), [1, 2]);
  await outbox.clear();
  assert.equal((await outbox.append(fix(2))).sequence, 3);
});

test("SQLite outbox purges prior account queue and blocks stale account handles", async () => {
  const database = new MemorySqlite();
  const first = new SqliteRunnerLocationOutbox(database, "runner-a");
  await first.append(fix(0));
  const second = new SqliteRunnerLocationOutbox(database, "runner-b");
  assert.deepEqual(await second.list(10), []);
  await assert.rejects(() => first.append(fix(1)), /different authenticated account/);
  assert.equal((await second.append(fix(2))).sequence, 1);
});
