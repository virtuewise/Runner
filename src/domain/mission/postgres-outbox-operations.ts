import type {
  OutboxDeadLetter, OutboxOperationalMetrics, OutboxOperationsStore, OutboxReplayResult,
} from "./outbox-operations.ts";

interface QueryResult<Row> { readonly rows: readonly Row[]; }
interface PgQueryable {
  query<Row = Record<string, unknown>>(sql: string, values?: unknown[]): Promise<QueryResult<Row>>;
}
interface PgClient extends PgQueryable { release(): void; }
export interface OutboxOperationsPool extends PgQueryable { connect(): Promise<PgClient>; }

const iso = (value: Date | string): string =>
  value instanceof Date ? value.toISOString() : new Date(value).toISOString();

/** Operational queries intentionally omit payloads and recipient data. */
export function createPostgresOutboxOperationsStore(pool: OutboxOperationsPool): OutboxOperationsStore {
  return {
    async listDeadLetters(input): Promise<readonly OutboxDeadLetter[]> {
      const result = await pool.query<{
        id: string; aggregate_id: string; event_type: string; attempts: number;
        last_error_code: string | null; dead_lettered_at: Date | string; created_at: Date | string;
      }>(`select id,aggregate_id,event_type,attempts,last_error_code,dead_lettered_at,created_at
        from public.transactional_outbox where dead_lettered_at is not null and published_at is null
        order by dead_lettered_at desc,id limit $1`, [input.limit]);
      return result.rows.map(row => ({
        id: row.id, aggregateId: row.aggregate_id, eventType: row.event_type,
        attempts: Number(row.attempts), lastErrorCode: row.last_error_code,
        deadLetteredAt: iso(row.dead_lettered_at), createdAt: iso(row.created_at),
      }));
    },

    async getMetrics(): Promise<OutboxOperationalMetrics> {
      const result = await pool.query<{
        pending: number; leased: number; dead_lettered: number; published: number;
        oldest_pending_age_seconds: number | string | null;
        average_delivery_latency_seconds: number | string | null;
      }>(`select
        count(*) filter (where published_at is null and dead_lettered_at is null)::int as pending,
        count(*) filter (where published_at is null and dead_lettered_at is null and lease_until > now())::int as leased,
        count(*) filter (where dead_lettered_at is not null and published_at is null)::int as dead_lettered,
        count(*) filter (where published_at is not null)::int as published,
        extract(epoch from (now()-(min(created_at) filter (where published_at is null and dead_lettered_at is null)))) as oldest_pending_age_seconds,
        avg(extract(epoch from (published_at-created_at))) filter (where published_at is not null) as average_delivery_latency_seconds
        from public.transactional_outbox`);
      const row = result.rows[0];
      return {
        pending: Number(row?.pending ?? 0), leased: Number(row?.leased ?? 0),
        deadLettered: Number(row?.dead_lettered ?? 0), published: Number(row?.published ?? 0),
        oldestPendingAgeSeconds: row?.oldest_pending_age_seconds == null ? null : Number(row.oldest_pending_age_seconds),
        averageDeliveryLatencySeconds: row?.average_delivery_latency_seconds == null
          ? null : Number(row.average_delivery_latency_seconds),
      };
    },

    async replayDeadLetter(input): Promise<OutboxReplayResult> {
      const client = await pool.connect();
      try {
        await client.query("begin");
        await client.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [
          input.actorId + ":" + input.idempotencyKey,
        ]);
        const prior = await client.query<{ outbox_id: string }>(
          "select outbox_id from public.outbox_replay_audit where actor_id=$1 and idempotency_key=$2",
          [input.actorId, input.idempotencyKey],
        );
        if (prior.rows[0]) {
          const result: OutboxReplayResult = prior.rows[0].outbox_id === input.id
            ? "already_replayed" : "conflict";
          await client.query("commit");
          return result;
        }
        const updated = await client.query<{ id: string }>(`update public.transactional_outbox
          set dead_lettered_at=null,last_error_code=null,attempts=0,available_at=$2,
            lease_until=null,lease_token=null
          where id=$1 and dead_lettered_at is not null and published_at is null
          returning id`, [input.id, input.now]);
        if (!updated.rows.length) {
          await client.query("commit");
          return "not_found";
        }
        await client.query(`insert into public.outbox_replay_audit
          (outbox_id,actor_id,reason,idempotency_key,replayed_at)
          values($1,$2,$3,$4,$5)`,
        [input.id, input.actorId, input.reason, input.idempotencyKey, input.now]);
        await client.query("commit");
        return "replayed";
      } catch (error) {
        try { await client.query("rollback"); } catch { /* Preserve the original failure. */ }
        throw error;
      } finally {
        client.release();
      }
    },
  };
}
