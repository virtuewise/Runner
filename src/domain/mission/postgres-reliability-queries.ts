import {
  summarizeRunnerReliability,
  type RunnerReliabilityEvent,
  type RunnerReliabilitySummary,
} from "./reliability-insights.ts";

interface QueryResult<Row> { readonly rows: readonly Row[]; }
export interface ReliabilityReadPool {
  query<Row = Record<string, unknown>>(sql: string, values?: unknown[]): Promise<QueryResult<Row>>;
}
interface ReliabilityEventRow {
  event_id: string;
  runner_id: string;
  event_type: RunnerReliabilityEvent["eventType"];
  occurred_at: Date | string;
  offer_id: string | null;
}

/** Read-only operational metrics. The role must come from verified server authentication. */
export class PostgresRunnerReliabilityQueries {
  private readonly pool: ReliabilityReadPool;

  constructor(pool: ReliabilityReadPool) {
    this.pool = pool;
  }

  async getRunnerReliability(input: {
    readonly authenticatedRole: "dispatcher" | "trust_operator";
    readonly windowStart: string;
    readonly windowEnd: string;
  }): Promise<readonly RunnerReliabilitySummary[]> {
    const start = Date.parse(input.windowStart);
    const end = Date.parse(input.windowEnd);
    if ((input.authenticatedRole !== "dispatcher" && input.authenticatedRole !== "trust_operator") ||
        !Number.isFinite(start) || !Number.isFinite(end) || start >= end ||
        end - start > 90 * 24 * 60 * 60 * 1000) {
      throw new Error("Invalid or unauthorized Runner reliability query");
    }

    const result = await this.pool.query<ReliabilityEventRow>(`with reliability_events as (
      select o.id as event_id, o.runner_id::text as runner_id,
        'dispatch.offer_created'::text as event_type, o.created_at as occurred_at,
        o.id::text as offer_id
      from public.dispatch_offers o
      where o.created_at >= $1::timestamptz and o.created_at < $2::timestamptz
      union all
      select e.event_id, e.payload->>'runnerId' as runner_id,
        e.event_type, e.occurred_at, e.payload->>'offerId' as offer_id
      from public.mission_events e
      where e.occurred_at >= $1::timestamptz and e.occurred_at < $2::timestamptz
        and e.event_type in ('dispatch.offer_accepted','dispatch.offer_declined','dispatch.offer_expired')
        and e.payload ? 'runnerId' and e.payload ? 'offerId'
      union all
      select e.event_id, e.actor_id::text as runner_id,
        e.event_type, e.occurred_at, null::text as offer_id
      from public.mission_events e
      where e.occurred_at >= $1::timestamptz and e.occurred_at < $2::timestamptz
        and e.event_type in ('mission.delivered','mission.failed')
        and e.actor_role = 'runner'
      union all
      select distinct e.event_id, l.assigned_runner_id::text as runner_id,
        e.event_type, e.occurred_at, null::text as offer_id
      from public.mission_events e
      join public.custody_handovers h
        on h.challenge_id::text = e.payload->>'challengeId'
      join public.mission_legs l
        on l.id = h.from_leg_id or l.id = h.to_leg_id
      where e.event_type = 'custody.handover_confirmed'
        and e.occurred_at >= $1::timestamptz and e.occurred_at < $2::timestamptz
        and l.assigned_runner_id is not null
    )
    select event_id, runner_id, event_type, occurred_at, offer_id
    from reliability_events
    where runner_id is not null
    order by occurred_at asc, runner_id asc
    limit 50001`, [input.windowStart, input.windowEnd]);

    if (result.rows.length > 50000) {
      throw new Error("Reliability reporting window exceeds the event limit; use a shorter window");
    }

    const events: RunnerReliabilityEvent[] = result.rows.map(row => ({
      runnerId: row.runner_id,
      eventType: row.event_type,
      occurredAt: row.occurred_at instanceof Date
        ? row.occurred_at.toISOString()
        : new Date(row.occurred_at).toISOString(),
      ...(row.offer_id ? { offerId: row.offer_id } : {}),
    }));
    return summarizeRunnerReliability({
      events, windowStart: input.windowStart, windowEnd: input.windowEnd,
    });
  }
}
