export type OperationsPrincipal =
  | { readonly actorId: string; readonly role: "runner" | "requester" }
  | { readonly actorId: string; readonly role: "dispatcher" | "trust_operator" };

export interface RunnerAvailabilityView {
  readonly id: string;
  readonly availableFrom: string;
  readonly availableUntil: string;
  readonly status: "available" | "unavailable";
}
export interface RunnerOfferInboxItem {
  readonly offerId: string;
  readonly missionId: string;
  readonly legId: string;
  readonly status: "offered";
  readonly expiresAt: string;
  readonly createdAt: string;
  readonly missionCategory: string;
  readonly pickup: Readonly<Record<string, unknown>>;
  readonly destination: Readonly<Record<string, unknown>>;
  readonly declaredValueMinor: number;
  readonly currency: string;
  readonly legNumber: number;
  readonly legStatus: string;
  readonly serviceWindowStart: string | null;
  readonly serviceWindowEnd: string | null;
}
export type RunnerAssignmentNextAction =
  | "navigate_to_pickup"
  | "verify_pickup"
  | "navigate_to_destination"
  | "verify_delivery"
  | "review_exception";
export interface RunnerAssignedWorkItem {
  readonly missionId: string;
  readonly missionStatus: string;
  readonly missionVersion: number;
  readonly missionCategory: string;
  readonly pickup: Readonly<Record<string, unknown>>;
  readonly destination: Readonly<Record<string, unknown>>;
  readonly legId: string;
  readonly legNumber: number;
  readonly legStatus: string;
  readonly serviceWindowStart: string | null;
  readonly serviceWindowEnd: string | null;
  readonly nextAction: RunnerAssignmentNextAction;
  readonly locationSharingEnabled: boolean;
}
export interface MissionTrackingLeg {
  readonly legId: string;
  readonly legNumber: number;
  readonly status: string;
  readonly runnerId: string | null;
  readonly origin: Readonly<Record<string, unknown>>;
  readonly destination: Readonly<Record<string, unknown>>;
  readonly serviceWindowStart: string | null;
  readonly serviceWindowEnd: string | null;
  readonly location: null | {
    readonly latitude: number;
    readonly longitude: number;
    readonly accuracyMetres: number;
    readonly capturedAt: string;
    readonly expiresAt: string;
  };
}
export interface MissionEventReplayItem {
  readonly eventId: string;
  readonly sequence: number;
  readonly actorRole: string;
  readonly eventType: string;
  readonly fromStatus: string | null;
  readonly toStatus: string;
  readonly occurredAt: string;
}
export interface MissionEventReplayPage {
  readonly events: readonly MissionEventReplayItem[];
  readonly hasMore: boolean;
  readonly nextCursor: number | null;
}
export interface MissionTrackingView {
  readonly missionId: string;
  readonly status: string;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly pickup: Readonly<Record<string, unknown>>;
  readonly destination: Readonly<Record<string, unknown>>;
  readonly legs: readonly MissionTrackingLeg[];
  readonly events: readonly { readonly sequence: number; readonly type: string; readonly occurredAt: string }[];
}
export interface IncidentQueueItem {
  readonly incidentId: string;
  readonly missionId: string;
  readonly missionStatus: string;
  readonly missionVersion: number;
  readonly legId: string | null;
  readonly category: string;
  readonly severity: string;
  readonly status: string;
  readonly title: string;
  readonly description: string;
  readonly reporterRole: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly version: number;
  readonly assignedOperatorId: string | null;
  readonly evidenceRefs: readonly string[];
}
export interface DispatcherCandidateRecommendation {
  readonly runnerId: string;
  readonly rank: number;
  readonly committedCapacitySlots: number;
  readonly capacity: number;
  readonly straightLineDistanceKm: number | null;
  readonly locationAccuracyMetres: number | null;
  readonly reasons: readonly ("active_workload_priority" | "pickup_proximity_tiebreak" | "fresh_consented_location" | "location_unavailable_not_used_for_eligibility")[];
}
export interface DispatcherCandidateRecommendationSet {
  readonly legId: string;
  readonly asOf: string;
  readonly rankingBasis: "workload_then_proximity" | "workload_only";
  readonly distanceDisclaimer: "Straight-line distance only; not road distance or ETA";
  readonly recommendations: readonly DispatcherCandidateRecommendation[];
}

export interface DispatcherQueueItem {
  readonly missionId: string;
  readonly missionStatus: string;
  readonly missionCreatedAt: string;
  readonly category: string;
  readonly pickup: Readonly<Record<string, unknown>>;
  readonly destination: Readonly<Record<string, unknown>>;
  readonly legId: string;
  readonly legNumber: number;
  readonly legStatus: string;
  readonly serviceWindowStart: string | null;
  readonly serviceWindowEnd: string | null;
  readonly assignedRunnerId: string | null;
  readonly activeOfferId: string | null;
  readonly activeOfferStatus: string | null;
  readonly offerExpiresAt: string | null;
  readonly runnerLocationStatus: "fresh" | "stale" | "not_shared" | "unavailable";
  readonly runnerLocationExpiresAt: string | null;
  readonly runnerLocation: null | {
    readonly latitude: number;
    readonly longitude: number;
    readonly accuracyMetres: number;
    readonly capturedAt: string;
    readonly expiresAt: string;
  };
}
interface QueryResult<Row> { readonly rows: readonly Row[]; }
interface PgQueryable { query<Row = Record<string, unknown>>(sql: string, values?: unknown[]): Promise<QueryResult<Row>>; }
export type NetworkOperationsReadPool = PgQueryable;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Driver rows are narrowed by the read-model mapping boundary.
type RawRow = Record<string, any>;
const asIso = (value: Date | string | null): string | null =>
  value === null ? null : value instanceof Date ? value.toISOString() : new Date(value).toISOString();
const asObject = (value: unknown): Readonly<Record<string, unknown>> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

function mapLocation(row: RawRow, now: string): MissionTrackingLeg["location"] {
  const latitude = Number(row.location_latitude);
  const longitude = Number(row.location_longitude);
  const accuracyMetres = Number(row.location_accuracy_metres);
  const capturedAt = row.location_captured_at instanceof Date
    ? row.location_captured_at.getTime()
    : Date.parse(row.location_captured_at);
  const expiresAt = row.location_expires_at instanceof Date
    ? row.location_expires_at.getTime()
    : Date.parse(row.location_expires_at);
  const nowMs = Date.parse(now);

  if (row.location_latitude === null || row.location_latitude === undefined ||
      row.location_longitude === null || row.location_longitude === undefined ||
      row.location_accuracy_metres === null || row.location_accuracy_metres === undefined ||
      !Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
      !Number.isFinite(longitude) || longitude < -180 || longitude > 180 ||
      !Number.isFinite(accuracyMetres) || accuracyMetres <= 0 || accuracyMetres > 100 ||
      !Number.isFinite(capturedAt) || !Number.isFinite(expiresAt) ||
      !Number.isFinite(nowMs) || capturedAt > nowMs || expiresAt <= nowMs ||
      expiresAt <= capturedAt) return null;

  return {
    latitude,
    longitude,
    accuracyMetres,
    capturedAt: new Date(capturedAt).toISOString(),
    expiresAt: new Date(expiresAt).toISOString(),
  };
}

function validCoordinatePair(latitude: unknown, longitude: unknown): { latitude: number; longitude: number } | null {
  const lat = typeof latitude === "number" ? latitude : typeof latitude === "string" && latitude.trim() ? Number(latitude) : NaN;
  const lon = typeof longitude === "number" ? longitude : typeof longitude === "string" && longitude.trim() ? Number(longitude) : NaN;
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180)
    return null;
  return { latitude: lat, longitude: lon };
}
function haversineKm(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const latitudeDelta = radians(b.latitude - a.latitude);
  const longitudeDelta = radians(b.longitude - a.longitude);
  const value = Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude)) * Math.sin(longitudeDelta / 2) ** 2;
  return 6371.0088 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(Math.max(0, 1 - value)));
}

/** Read models only. All identity and role values must come from verified server authentication. */
export class PostgresNetworkOperationsQueries {
  private readonly pool: NetworkOperationsReadPool;
  constructor(pool: NetworkOperationsReadPool) { this.pool = pool; }

  async getRunnerAvailability(input: {
    readonly authenticatedRunnerId: string;
    readonly now: string;
  }): Promise<readonly RunnerAvailabilityView[]> {
    if (!input.authenticatedRunnerId || !Number.isFinite(Date.parse(input.now)))
      throw new Error("Invalid Runner availability query");
    const result = await this.pool.query<RawRow>(`select id,available_from,available_until,status
      from public.runner_availability_windows
      where runner_id=$1 and status in ('available','unavailable') and available_until>$2::timestamptz
      order by available_from asc limit 100`,[input.authenticatedRunnerId,input.now]);
    return result.rows.map(row => ({
      id: row.id, availableFrom: asIso(row.available_from)!,
      availableUntil: asIso(row.available_until)!, status: row.status,
    }));
  }

  async getRunnerOfferInbox(input: {
    readonly authenticatedRunnerId: string;
    readonly now: string;
    readonly limit?: number;
  }): Promise<readonly RunnerOfferInboxItem[]> {
    const limit = input.limit ?? 50;
    if (!input.authenticatedRunnerId || !Number.isFinite(Date.parse(input.now)) ||
        !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error("Invalid offer inbox query");
    const result = await this.pool.query<RawRow>(`select o.id as offer_id,o.mission_id,o.leg_id,o.status,
      o.expires_at,o.created_at,m.category,m.pickup,m.destination,m.declared_value_minor,m.currency,
      l.leg_number,l.status as leg_status,l.service_window_start,l.service_window_end
      from public.dispatch_offers o
      join public.missions m on m.id=o.mission_id
      join public.mission_legs l on l.id=o.leg_id
      where o.runner_id=$1 and o.status='offered' and o.expires_at>$2::timestamptz
        and l.status='open' and m.status in ('open','matching')
      order by o.expires_at asc,o.created_at desc limit $3`,
      [input.authenticatedRunnerId,input.now,limit]);
    return result.rows.map(row => ({
      offerId: row.offer_id, missionId: row.mission_id, legId: row.leg_id,
      status: "offered", expiresAt: asIso(row.expires_at)!, createdAt: asIso(row.created_at)!,
      missionCategory: row.category, pickup: asObject(row.pickup), destination: asObject(row.destination),
      declaredValueMinor: Number(row.declared_value_minor), currency: row.currency,
      legNumber: Number(row.leg_number), legStatus: row.leg_status,
      serviceWindowStart: asIso(row.service_window_start), serviceWindowEnd: asIso(row.service_window_end),
    }));
  }

  async getRunnerAssignedWork(input: {
    readonly authenticatedRunnerId: string;
    readonly now: string;
    readonly limit?: number;
  }): Promise<readonly RunnerAssignedWorkItem[]> {
    const limit = input.limit ?? 50;
    if (!input.authenticatedRunnerId || !Number.isFinite(Date.parse(input.now)) ||
        !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error("Invalid assigned work query");
    const result = await this.pool.query<RawRow>(`select m.id as mission_id,m.status as mission_status,m.version as mission_version,
      m.category,m.pickup,m.destination,l.id as leg_id,l.leg_number,l.status as leg_status,
      l.service_window_start,l.service_window_end,coalesce(consent.enabled,false) as location_sharing_enabled,
      case
        when m.status in ('safety_hold','customs_hold','disputed') or l.status in ('failed','cancelled') then 'review_exception'
        when l.status in ('assigned','runner_en_route') then 'navigate_to_pickup'
        when l.status='at_pickup' then 'verify_pickup'
        when l.status='in_custody' then 'navigate_to_destination'
        when l.status='en_route_to_destination' then 'verify_delivery'
        else 'review_exception'
      end as next_action
      from public.missions m join public.mission_legs l on l.mission_id=m.id
      left join public.runner_location_sharing consent on consent.runner_id=$1 and consent.purpose='active_mission'
      where l.assigned_runner_id=$1
        and m.status in ('assigned','runner_en_route','at_pickup','in_custody','en_route_to_destination',
          'disputed','safety_hold','customs_hold')
        and l.status not in ('delivered','cancelled','failed')
      order by case when m.status in ('safety_hold','customs_hold','disputed') then 0 else 1 end,
        l.service_window_start nulls last,m.updated_at desc limit $2`,
      [input.authenticatedRunnerId, limit]);
    return result.rows.map(row => ({
      missionId: row.mission_id, missionStatus: row.mission_status, missionVersion: Number(row.mission_version),
      missionCategory: row.category, pickup: asObject(row.pickup), destination: asObject(row.destination),
      legId: row.leg_id, legNumber: Number(row.leg_number), legStatus: row.leg_status,
      serviceWindowStart: asIso(row.service_window_start), serviceWindowEnd: asIso(row.service_window_end),
      nextAction: row.next_action, locationSharingEnabled: row.location_sharing_enabled === true,
    }));
  }

  async getMissionTracking(input: {
    readonly principal: OperationsPrincipal;
    readonly missionId: string;
    readonly now: string;
  }): Promise<MissionTrackingView | null> {
    if (!input.missionId || !input.principal.actorId || !Number.isFinite(Date.parse(input.now)))
      throw new Error("Invalid mission tracking query");
    const accessPredicate = input.principal.role === "requester"
      ? "m.requester_id=$2"
      : input.principal.role === "runner"
        ? "exists(select 1 from public.mission_legs own_leg where own_leg.mission_id=m.id and own_leg.assigned_runner_id=$2)"
        : "true";
    const header = await this.pool.query<RawRow>(`select m.id,m.status,m.version,m.created_at,m.updated_at,m.pickup,m.destination
      from public.missions m where m.id=$1 and ${accessPredicate} limit 1`,
      [input.missionId,input.principal.actorId]);
    if (!header.rows[0]) return null;
    const legs = await this.pool.query<RawRow>(`select l.id as leg_id,l.leg_number,l.status,l.assigned_runner_id,
      l.origin,l.destination,l.service_window_start,l.service_window_end,
      s.latitude as location_latitude,s.longitude as location_longitude,
      s.accuracy_metres as location_accuracy_metres,s.captured_at as location_captured_at,
      s.expires_at as location_expires_at
      from public.mission_legs l
      left join public.runner_location_snapshots s on s.runner_id=l.assigned_runner_id
        and s.expires_at>$2::timestamptz
        and s.captured_at<=$2::timestamptz
        and s.expires_at>s.captured_at
        and exists(select 1 from public.runner_location_sharing consent
          where consent.runner_id=s.runner_id and consent.purpose='active_mission' and consent.enabled=true)
      where l.mission_id=$1 order by l.leg_number`,[input.missionId,input.now]);
    const events = await this.pool.query<RawRow>(`select sequence,event_type,occurred_at
      from public.mission_events where mission_id=$1 order by sequence desc limit 100`,[input.missionId]);
    const row = header.rows[0];
    return {
      missionId: row.id, status: row.status, version: Number(row.version),
      createdAt: asIso(row.created_at)!, updatedAt: asIso(row.updated_at)!,
      pickup: asObject(row.pickup), destination: asObject(row.destination),
      legs: legs.rows.map(leg => ({
        legId: leg.leg_id, legNumber: Number(leg.leg_number), status: leg.status,
        runnerId: leg.assigned_runner_id, origin: asObject(leg.origin), destination: asObject(leg.destination),
        serviceWindowStart: asIso(leg.service_window_start), serviceWindowEnd: asIso(leg.service_window_end),
        location: mapLocation(leg, input.now),
      })),
      events: events.rows.map(event => ({
        sequence: Number(event.sequence), type: event.event_type, occurredAt: asIso(event.occurred_at)!,
      })).reverse(),
    };
  }

  async getMissionEvents(input: {
    readonly principal: OperationsPrincipal;
    readonly missionId: string;
    readonly afterSequence: number;
    readonly limit?: number;
  }): Promise<MissionEventReplayPage | null> {
    const limit = input.limit ?? 100;
    if (!input.missionId || !input.principal.actorId ||
        !Number.isSafeInteger(input.afterSequence) || input.afterSequence < 0 ||
        !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      throw new Error("Invalid mission event replay query");
    }
    const accessPredicate = input.principal.role === "requester"
      ? "m.requester_id=$2"
      : input.principal.role === "runner"
        ? "exists(select 1 from public.mission_legs own_leg where own_leg.mission_id=m.id and own_leg.assigned_runner_id=$2)"
        : "true";
    const mission = await this.pool.query<RawRow>(
      `select m.id from public.missions m where m.id=$1 and ${accessPredicate} limit 1`,
      [input.missionId, input.principal.actorId],
    );
    if (!mission.rows[0]) return null;
    const result = await this.pool.query<RawRow>(`select event_id,sequence,actor_role,event_type,
      from_status,to_status,occurred_at
      from public.mission_events
      where mission_id=$1 and sequence>$2
      order by sequence asc limit $3`,
    [input.missionId, input.afterSequence, limit + 1]);
    const hasMore = result.rows.length > limit;
    const rows = hasMore ? result.rows.slice(0, limit) : result.rows;
    const events = rows.map(row => ({
      eventId: row.event_id,
      sequence: Number(row.sequence),
      actorRole: row.actor_role,
      eventType: row.event_type,
      fromStatus: row.from_status,
      toStatus: row.to_status,
      occurredAt: asIso(row.occurred_at)!,
    }));
    return {
      events,
      hasMore,
      nextCursor: events.length > 0 ? events[events.length - 1]!.sequence : null,
    };
  }

  async getIncidentQueue(input: {
    readonly principal: OperationsPrincipal;
    readonly now: string;
    readonly limit?: number;
  }): Promise<readonly IncidentQueueItem[]> {
    if (input.principal.role !== "trust_operator") throw new Error("Trust operator role required");
    const limit = input.limit ?? 100;
    if (!input.principal.actorId || !Number.isFinite(Date.parse(input.now)) ||
        !Number.isSafeInteger(limit) || limit < 1 || limit > 250) throw new Error("Invalid incident queue query");
    const result = await this.pool.query<RawRow>(`select i.id as incident_id,i.mission_id,m.status as mission_status,
      m.version as mission_version,i.leg_id,i.category,i.severity,i.status,i.title,i.description,i.reporter_role,
      i.created_at,i.updated_at,i.version,i.assigned_operator_id,i.evidence_refs
      from public.mission_incidents i join public.missions m on m.id=i.mission_id
      where i.status in ('open','triaged','investigating') or m.status='safety_hold'
      order by case i.severity when 'critical' then 0 when 'high' then 1 when 'medium' then 2 else 3 end,
        i.created_at asc limit $1`,[limit]);
    return result.rows.map(row => ({
      incidentId:row.incident_id,missionId:row.mission_id,missionStatus:row.mission_status,
      missionVersion:Number(row.mission_version),legId:row.leg_id,
      category:row.category,severity:row.severity,status:row.status,title:row.title,description:row.description,
      reporterRole:row.reporter_role,createdAt:asIso(row.created_at)!,updatedAt:asIso(row.updated_at)!,
      version:Number(row.version),assignedOperatorId:row.assigned_operator_id,evidenceRefs:row.evidence_refs??[],
    }));
  }

  async getDispatcherCandidateRecommendations(input: {
    readonly principal: OperationsPrincipal;
    readonly legId: string;
    readonly now: string;
    readonly limit?: number;
  }): Promise<DispatcherCandidateRecommendationSet | null> {
    if (input.principal.role !== "dispatcher" && input.principal.role !== "trust_operator")
      throw new Error("Dispatcher role required");
    const limit = input.limit ?? 25;
    if (!input.principal.actorId || !input.legId || input.legId.length > 128 ||
        !Number.isFinite(Date.parse(input.now)) || !Number.isSafeInteger(limit) || limit < 1 || limit > 50)
      throw new Error("Invalid dispatcher candidate recommendation query");
    const result = await this.pool.query<RawRow>(`select l.id as leg_id,
      l.origin->>'latitude' as pickup_latitude,l.origin->>'longitude' as pickup_longitude,
      rp.runner_id,rp.max_active_legs as capacity,
      (select count(*) from public.mission_legs active where active.assigned_runner_id=rp.runner_id
        and active.status not in ('delivered','cancelled','failed')) +
      (select count(*) from public.dispatch_offers pending where pending.runner_id=rp.runner_id
        and pending.status='offered' and pending.expires_at>$2::timestamptz) as committed_capacity_slots,
      case when consent.enabled=true and snapshot.expires_at>$2::timestamptz
        and snapshot.captured_at<=$2::timestamptz and snapshot.expires_at>snapshot.captured_at
        and snapshot.accuracy_metres>0 and snapshot.accuracy_metres<=100
        then snapshot.latitude else null end as location_latitude,
      case when consent.enabled=true and snapshot.expires_at>$2::timestamptz
        and snapshot.captured_at<=$2::timestamptz and snapshot.expires_at>snapshot.captured_at
        and snapshot.accuracy_metres>0 and snapshot.accuracy_metres<=100
        then snapshot.longitude else null end as location_longitude,
      case when consent.enabled=true and snapshot.expires_at>$2::timestamptz
        and snapshot.captured_at<=$2::timestamptz and snapshot.expires_at>snapshot.captured_at
        and snapshot.accuracy_metres>0 and snapshot.accuracy_metres<=100
        then snapshot.accuracy_metres else null end as location_accuracy_metres
      from public.mission_legs l
      join public.missions m on m.id=l.mission_id
      cross join public.runner_profiles rp
      left join public.runner_location_sharing consent on consent.runner_id=rp.runner_id
        and consent.purpose='active_mission'
      left join public.runner_location_snapshots snapshot on snapshot.runner_id=rp.runner_id
      where l.id=$1 and l.status='open' and m.status in ('open','matching')
        and l.service_window_start<=$2::timestamptz and l.service_window_end>=$2::timestamptz
        and rp.identity_status='verified' and rp.qualification_status='qualified' and rp.is_active=true
        and rp.max_active_legs > (
          (select count(*) from public.mission_legs active where active.assigned_runner_id=rp.runner_id
            and active.status not in ('delivered','cancelled','failed')) +
          (select count(*) from public.dispatch_offers pending where pending.runner_id=rp.runner_id
            and pending.status='offered' and pending.expires_at>$2::timestamptz))
        and not exists(select 1 from public.dispatch_offers existing_offer
          where existing_offer.leg_id=l.id and existing_offer.runner_id=rp.runner_id
            and existing_offer.status='offered' and existing_offer.expires_at>$2::timestamptz)
        and exists(select 1 from public.runner_availability_windows availability_window
          where availability_window.runner_id=rp.runner_id and availability_window.status='available'
            and availability_window.available_from<=l.service_window_start
            and availability_window.available_until>=l.service_window_end)
        and not exists(select 1 from jsonb_array_elements_text(
          coalesce(m.manifest->'requiredCapabilities','[]'::jsonb)) required(code)
          where not exists(select 1 from public.runner_capabilities capability
            where capability.runner_id=rp.runner_id and capability.capability_code=required.code
              and capability.status='verified'
              and (capability.valid_until is null or capability.valid_until>$2::timestamptz)))
        and exists(select 1 from public.runner_jurisdictions jurisdiction
          where jurisdiction.runner_id=rp.runner_id and jurisdiction.country_code=l.origin->>'countryCode'
            and jurisdiction.status='approved')
        and exists(select 1 from public.runner_jurisdictions jurisdiction
          where jurisdiction.runner_id=rp.runner_id and jurisdiction.country_code=l.destination->>'countryCode'
            and jurisdiction.status='approved')
        and (m.manifest->>'requiredVehicleClass' is null or m.manifest->>'requiredVehicleClass'=rp.vehicle_class)
      order by committed_capacity_slots asc,rp.runner_id asc
      limit 250`,[input.legId,input.now]);
    if (!result.rows.length) {
      const leg = await this.pool.query<RawRow>(`select l.id from public.mission_legs l
        join public.missions m on m.id=l.mission_id
        where l.id=$1 and l.status='open' and m.status in ('open','matching')
          and l.service_window_start<=$2::timestamptz and l.service_window_end>=$2::timestamptz
        limit 1`,[input.legId,input.now]);
      return leg.rows[0] ? {
        legId: input.legId, asOf: new Date(input.now).toISOString(), rankingBasis: "workload_only",
        distanceDisclaimer: "Straight-line distance only; not road distance or ETA", recommendations: [],
      } : null;
    }
    const pickup = validCoordinatePair(result.rows[0]?.pickup_latitude,result.rows[0]?.pickup_longitude);
    const candidates = result.rows.map(row => {
      const location = validCoordinatePair(row.location_latitude,row.location_longitude);
      const accuracy = row.location_accuracy_metres === null || row.location_accuracy_metres === undefined
        ? null : Number(row.location_accuracy_metres);
      const distance = pickup && location && accuracy !== null && Number.isFinite(accuracy) && accuracy > 0 && accuracy <= 100
        ? haversineKm(pickup,location) : null;
      return {
        runnerId: String(row.runner_id),
        committedCapacitySlots: Number(row.committed_capacity_slots),
        capacity: Number(row.capacity),
        straightLineDistanceKm: distance === null ? null : Math.round(distance * 10) / 10,
        locationAccuracyMetres: distance === null ? null : accuracy,
      };
    });
    const workloadLevels = [...new Set(candidates.map(candidate => candidate.committedCapacitySlots))].sort((a,b) => a-b);
    const ranked = workloadLevels.flatMap(level => {
      const group = candidates.filter(candidate => candidate.committedCapacitySlots === level);
      // Never penalize a Runner for declining location sharing: proximity ranks a workload tier
      // only when every candidate in that tier has a fresh, consented, accurate location.
      const proximityUsed = group.length > 1 && group.every(candidate => candidate.straightLineDistanceKm !== null);
      group.sort((a,b) => proximityUsed
        ? a.straightLineDistanceKm!-b.straightLineDistanceKm! || a.runnerId.localeCompare(b.runnerId)
        : a.runnerId.localeCompare(b.runnerId));
      return group.map(candidate => ({ ...candidate, proximityUsed }));
    }).slice(0,limit);
    const hasProximity = ranked.some(candidate => candidate.proximityUsed);
    return {
      legId: input.legId,
      asOf: new Date(input.now).toISOString(),
      rankingBasis: hasProximity ? "workload_then_proximity" : "workload_only",
      distanceDisclaimer: "Straight-line distance only; not road distance or ETA",
      recommendations: ranked.map((candidate,index) => ({
        runnerId: candidate.runnerId,
        committedCapacitySlots: candidate.committedCapacitySlots,
        capacity: candidate.capacity,
        straightLineDistanceKm: candidate.straightLineDistanceKm,
        locationAccuracyMetres: candidate.locationAccuracyMetres,
        rank: index+1,
        reasons: [
          "active_workload_priority" as const,
          ...(candidate.straightLineDistanceKm !== null ? ["fresh_consented_location" as const] : []),
          ...(candidate.proximityUsed ? ["pickup_proximity_tiebreak" as const] : []),
          ...(candidate.straightLineDistanceKm === null
            ? ["location_unavailable_not_used_for_eligibility" as const] : []),
        ],
      })),
    };
  }

  async getDispatcherQueue(input: {
    readonly principal: OperationsPrincipal;
    readonly now: string;
    readonly limit?: number;
  }): Promise<readonly DispatcherQueueItem[]> {
    if (input.principal.role !== "dispatcher" && input.principal.role !== "trust_operator")
      throw new Error("Dispatcher role required");
    const limit = input.limit ?? 100;
    if (!input.principal.actorId || !Number.isFinite(Date.parse(input.now)) ||
        !Number.isSafeInteger(limit) || limit < 1 || limit > 250) throw new Error("Invalid dispatcher queue query");
    const result = await this.pool.query<RawRow>(`select m.id as mission_id,m.status as mission_status,m.created_at as mission_created_at,
      m.category,m.pickup,m.destination,l.id as leg_id,l.leg_number,l.status as leg_status,
      l.service_window_start,l.service_window_end,l.assigned_runner_id,
      o.id as active_offer_id,o.status as active_offer_status,o.expires_at as offer_expires_at,
      case when s.expires_at>$1::timestamptz and s.captured_at<=$1::timestamptz
        and s.expires_at>s.captured_at then s.latitude else null end as location_latitude,
      case when s.expires_at>$1::timestamptz and s.captured_at<=$1::timestamptz
        and s.expires_at>s.captured_at then s.longitude else null end as location_longitude,
      case when s.expires_at>$1::timestamptz and s.captured_at<=$1::timestamptz
        and s.expires_at>s.captured_at then s.accuracy_metres else null end as location_accuracy_metres,
      case when s.expires_at>$1::timestamptz and s.captured_at<=$1::timestamptz
        and s.expires_at>s.captured_at then s.captured_at else null end as location_captured_at,
      s.expires_at as location_expires_at,
      case when l.assigned_runner_id is null then 'unavailable'
        when consent.enabled is distinct from true then 'not_shared'
        when s.runner_id is null then 'unavailable'
        when s.expires_at<=$1::timestamptz or s.captured_at>$1::timestamptz
          or s.expires_at<=s.captured_at then 'stale'
        else 'fresh' end as runner_location_status
      from public.missions m join public.mission_legs l on l.mission_id=m.id
      left join lateral (select offer.id,offer.status,offer.expires_at from public.dispatch_offers offer
        where offer.leg_id=l.id and offer.status in ('offered','accepted')
        order by offer.created_at desc limit 1) o on true
      left join public.runner_location_sharing consent on consent.runner_id=l.assigned_runner_id
        and consent.purpose='active_mission'
      left join public.runner_location_snapshots s on s.runner_id=l.assigned_runner_id
        and consent.enabled=true
      where m.status in ('open','matching','assigned','runner_en_route','at_pickup','in_custody',
        'en_route_to_destination','disputed','safety_hold','customs_hold')
        and l.status not in ('delivered','cancelled','failed')
      order by case when m.status in ('safety_hold','customs_hold','disputed') then 0 else 1 end,
        l.service_window_start nulls last,m.created_at
      limit $2`,[input.now,limit]);
    return result.rows.map(row => ({
      missionId: row.mission_id, missionStatus: row.mission_status,
      missionCreatedAt: asIso(row.mission_created_at)!, category: row.category,
      pickup: asObject(row.pickup), destination: asObject(row.destination),
      legId: row.leg_id, legNumber: Number(row.leg_number), legStatus: row.leg_status,
      serviceWindowStart: asIso(row.service_window_start), serviceWindowEnd: asIso(row.service_window_end),
      assignedRunnerId: row.assigned_runner_id, activeOfferId: row.active_offer_id,
      activeOfferStatus: row.active_offer_status, offerExpiresAt: asIso(row.offer_expires_at),
      runnerLocationStatus: row.runner_location_status,
      runnerLocationExpiresAt: asIso(row.location_expires_at),
      runnerLocation: mapLocation(row, input.now),
    }));
  }
}

export function createPostgresNetworkOperationsQueries(pool: NetworkOperationsReadPool): PostgresNetworkOperationsQueries {
  return new PostgresNetworkOperationsQueries(pool);
}
