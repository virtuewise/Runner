import type { ExpiredRunnerLocationStore } from "./location-retention.ts";

export interface RunnerLocationRetentionPgPool {
  query<Row = Record<string, unknown>>(sql: string, values?: unknown[]): Promise<{
    readonly rows: readonly Row[];
    readonly rowCount: number | null;
  }>;
}

/** PostgreSQL cleanup uses a bounded SKIP LOCKED batch so multiple processes may safely run it. */
export class PostgresRunnerLocationRetentionStore implements ExpiredRunnerLocationStore {
  private readonly pool: RunnerLocationRetentionPgPool;

  constructor(pool: RunnerLocationRetentionPgPool) {
    this.pool = pool;
  }

  async deleteExpiredSnapshots(input: { readonly now: string; readonly limit: number }): Promise<number> {
    const result = await this.pool.query<{ runner_id: string }>(`with expired as (
      select runner_id
      from public.runner_location_snapshots
      where expires_at <= $1::timestamptz
      order by expires_at asc
      limit $2
      for update skip locked
    )
    delete from public.runner_location_snapshots snapshot
    using expired
    where snapshot.runner_id=expired.runner_id
      and snapshot.expires_at <= $1::timestamptz
    returning snapshot.runner_id`, [input.now, input.limit]);
    return result.rowCount ?? result.rows.length;
  }
}

export function createPostgresRunnerLocationRetentionStore(
  pool: RunnerLocationRetentionPgPool,
): PostgresRunnerLocationRetentionStore {
  return new PostgresRunnerLocationRetentionStore(pool);
}
