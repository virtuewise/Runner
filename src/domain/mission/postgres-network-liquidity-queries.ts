import {
  mapNetworkLiquidityBucket,
  type NetworkLiquidityBucket,
} from "./network-liquidity-insights.ts";

interface QueryResult<Row> { readonly rows: readonly Row[]; }
export interface NetworkLiquidityReadPool {
  query<Row = Record<string, unknown>>(sql: string, values?: unknown[]): Promise<QueryResult<Row>>;
}
interface LiquidityRow {
  country_code: string;
  bucket_start: Date | string;
  authorized_available_runners: number | string;
  available_capacity_slots: number | string;
  open_leg_demand: number | string;
}

/** Aggregated country-level planning data. Role must be derived from verified server authentication. */
export class PostgresNetworkLiquidityQueries {
  private readonly pool: NetworkLiquidityReadPool;

  constructor(pool: NetworkLiquidityReadPool) {
    this.pool = pool;
  }

  async getNetworkLiquidity(input: {
    readonly authenticatedRole: "dispatcher" | "trust_operator";
    readonly now: string;
    readonly horizonHours?: number;
  }): Promise<readonly NetworkLiquidityBucket[]> {
    const horizonHours = input.horizonHours ?? 24;
    if ((input.authenticatedRole !== "dispatcher" && input.authenticatedRole !== "trust_operator") ||
        !Number.isFinite(Date.parse(input.now)) ||
        !Number.isSafeInteger(horizonHours) || horizonHours < 1 || horizonHours > 168) {
      throw new Error("Invalid or unauthorized network liquidity query");
    }

    const result = await this.pool.query<LiquidityRow>(`with buckets as (
      select generate_series(
        date_trunc('hour', $1::timestamptz at time zone 'UTC') at time zone 'UTC',
        (date_trunc('hour', $1::timestamptz at time zone 'UTC') at time zone 'UTC') + (($2 - 1) * interval '1 hour'),
        interval '1 hour'
      ) as bucket_start
    ),
    countries as (
      select country_code from (
        select distinct upper(rj.country_code) as country_code
        from public.runner_jurisdictions rj
        where rj.status = 'approved'
        union
        select distinct upper(l.origin->>'countryCode') as country_code
        from public.mission_legs l
        join public.missions m on m.id = l.mission_id
        where l.status = 'open' and m.status in ('open','matching')
          and nullif(l.origin->>'countryCode','') is not null
      ) known_countries
      order by country_code
      limit 250
    ),
    supply_candidates as (
      select distinct rj.country_code, b.bucket_start, rp.runner_id,
        greatest(0, rp.max_active_legs - coalesce(active.active_count,0) -
          coalesce(pending.pending_count,0)) as free_slots
      from buckets b
      join public.runner_profiles rp
        on rp.identity_status = 'verified' and rp.qualification_status = 'qualified' and rp.is_active
      join public.runner_jurisdictions rj
        on rj.runner_id = rp.runner_id and rj.status = 'approved'
      join public.runner_availability_windows aw
        on aw.runner_id = rp.runner_id and aw.status = 'available'
        and aw.available_from < b.bucket_start + interval '1 hour'
        and aw.available_until > b.bucket_start
      left join lateral (
        select count(*)::integer as active_count
        from public.mission_legs l
        where l.assigned_runner_id = rp.runner_id
          and l.status not in ('delivered','cancelled','failed')
      ) active on true
      left join lateral (
        select count(*)::integer as pending_count
        from public.dispatch_offers o
        where o.runner_id = rp.runner_id and o.status = 'offered'
          and o.expires_at > b.bucket_start
      ) pending on true
    ),
    supply as (
      select country_code, bucket_start, count(*) filter (where free_slots > 0)::integer as authorized_available_runners,
        sum(free_slots)::integer as available_capacity_slots
      from supply_candidates
      group by country_code, bucket_start
    ),
    demand as (
      select upper(l.origin->>'countryCode') as country_code, b.bucket_start,
        count(distinct l.id)::integer as open_leg_demand
      from buckets b
      join public.mission_legs l
        on l.status = 'open'
        and l.service_window_start < b.bucket_start + interval '1 hour'
        and l.service_window_end > b.bucket_start
      join public.missions m on m.id = l.mission_id and m.status in ('open','matching')
      where nullif(l.origin->>'countryCode','') is not null
      group by upper(l.origin->>'countryCode'), b.bucket_start
    )
    select c.country_code, b.bucket_start,
      coalesce(s.authorized_available_runners,0)::integer as authorized_available_runners,
      coalesce(s.available_capacity_slots,0)::integer as available_capacity_slots,
      coalesce(d.open_leg_demand,0)::integer as open_leg_demand
    from countries c cross join buckets b
    left join supply s on s.country_code = c.country_code and s.bucket_start = b.bucket_start
    left join demand d on d.country_code = c.country_code and d.bucket_start = b.bucket_start
    order by c.country_code, b.bucket_start
    limit 42001`, [input.now, horizonHours]);

    if (result.rows.length > 42000) {
      throw new Error("Network liquidity result exceeds the reporting limit");
    }
    return result.rows.map(row => mapNetworkLiquidityBucket({
      countryCode: row.country_code,
      bucketStart: row.bucket_start instanceof Date
        ? row.bucket_start.toISOString()
        : new Date(row.bucket_start).toISOString(),
      authorizedAvailableRunners: Number(row.authorized_available_runners),
      availableCapacitySlots: Number(row.available_capacity_slots),
      openLegDemand: Number(row.open_leg_demand),
    }));
  }
}
