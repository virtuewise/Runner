import type { AuthorizedCustodyIssue, CustodyAuthorization } from "./custody-handlers.ts";
import { validateHandoverGeofence } from "../domain/mission/handover-geofence.ts";

interface CustodyAuthorizationRow {
  readonly requester_id: string;
  readonly mission_status: string;
  readonly leg_id: string;
  readonly leg_number: number;
  readonly leg_status: string;
  readonly assigned_runner_id: string | null;
  readonly receiving_leg_id: string | null;
  readonly receiving_leg_number: number | null;
  readonly receiving_leg_status: string | null;
  readonly receiving_runner_id: string | null;
  readonly has_following_leg: boolean;
  readonly origin_latitude: string | number | null;
  readonly origin_longitude: string | number | null;
  readonly destination_latitude: string | number | null;
  readonly destination_longitude: string | number | null;
  readonly location_sharing_enabled: boolean | null;
  readonly location_latitude: number | null;
  readonly location_longitude: number | null;
  readonly location_accuracy_metres: number | null;
  readonly location_captured_at: Date | string | null;
  readonly location_expires_at: Date | string | null;
}
interface QueryResult<Row> { readonly rows: readonly Row[]; }
export interface CustodyAuthorizationPool {
  query<Row = Record<string, unknown>>(sql: string, values?: unknown[]): Promise<QueryResult<Row>>;
}

const CUSTODY_CAPABLE_LEG_STATUSES = new Set([
  "assigned", "runner_en_route", "at_pickup", "in_custody", "en_route_to_handover", "handover_pending",
]);

const TERMINAL_MISSION_STATUSES = new Set([
  "delivered", "closed", "cancelled", "expired", "failed", "disputed", "safety_hold", "customs_hold",
]);

function asIso(value: Date | string | null): string | null {
  if (value === null) return null;
  const timestamp = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

function coordinate(value: number | string | null): number {
  if (typeof value === "number") return value;
  return typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
}

function hasGpsHandoverProximity(
  row: CustodyAuthorizationRow,
  input: { readonly now: string; readonly target: "pickup" | "destination" },
): boolean {
  const targetLatitude = coordinate(input.target === "pickup" ? row.origin_latitude : row.destination_latitude);
  const targetLongitude = coordinate(input.target === "pickup" ? row.origin_longitude : row.destination_longitude);
  const capturedAt = asIso(row.location_captured_at);
  const expiresAt = asIso(row.location_expires_at);
  if (capturedAt === null || expiresAt === null || row.location_latitude === null ||
      row.location_longitude === null || row.location_accuracy_metres === null) return false;
  return validateHandoverGeofence({
    targetLatitude,
    targetLongitude,
    runnerLatitude: row.location_latitude,
    runnerLongitude: row.location_longitude,
    accuracyMetres: row.location_accuracy_metres,
    capturedAt,
    expiresAt,
    now: input.now,
    locationConsented: row.location_sharing_enabled === true,
  }).ok;
}

/**
 * Resolves custody participants from persisted mission ownership and leg assignments.
 * Pickup/final-delivery challenges additionally require a fresh, accurate, explicitly
 * consented GPS fix inside the corresponding physical handover geofence.
 */
export function createPostgresCustodyAuthorization(
  pool: CustodyAuthorizationPool,
): CustodyAuthorization {
  return {
    async authorizeIssue(input): Promise<AuthorizedCustodyIssue | null> {
      if (
        !Number.isFinite(Date.parse(input.now)) ||
        (input.purpose === "relay_handover" && !input.receivingLegId) ||
        (input.purpose !== "relay_handover" && input.receivingLegId !== undefined)
      ) return null;

      const result = await pool.query<CustodyAuthorizationRow>(
        "SELECT m.requester_id, m.status AS mission_status, " +
        "l.id AS leg_id, l.leg_number, l.status AS leg_status, l.assigned_runner_id, " +
        "rl.id AS receiving_leg_id, rl.leg_number AS receiving_leg_number, " +
        "rl.status AS receiving_leg_status, rl.assigned_runner_id AS receiving_runner_id, " +
        "EXISTS (SELECT 1 FROM public.mission_legs next_leg WHERE next_leg.mission_id = m.id " +
        "AND next_leg.leg_number > l.leg_number) AS has_following_leg, " +
        "l.origin->>'latitude' AS origin_latitude, l.origin->>'longitude' AS origin_longitude, " +
        "l.destination->>'latitude' AS destination_latitude, l.destination->>'longitude' AS destination_longitude, " +
        "consent.enabled AS location_sharing_enabled, snapshot.latitude AS location_latitude, " +
        "snapshot.longitude AS location_longitude, snapshot.accuracy_metres AS location_accuracy_metres, " +
        "snapshot.captured_at AS location_captured_at, snapshot.expires_at AS location_expires_at " +
        "FROM public.missions m " +
        "JOIN public.mission_legs l ON l.mission_id = m.id " +
        "LEFT JOIN public.mission_legs rl ON rl.id = $3 AND rl.mission_id = m.id " +
        "LEFT JOIN public.runner_location_sharing consent ON consent.runner_id = l.assigned_runner_id " +
        "AND consent.purpose = 'active_mission' " +
        "LEFT JOIN public.runner_location_snapshots snapshot ON snapshot.runner_id = l.assigned_runner_id " +
        "WHERE m.id = $1 AND l.id = $2",
        [input.missionId, input.legId, input.receivingLegId ?? null],
      );
      const row = result.rows[0];
      if (!row || TERMINAL_MISSION_STATUSES.has(row.mission_status) || !CUSTODY_CAPABLE_LEG_STATUSES.has(row.leg_status)) {
        return null;
      }

      if (input.purpose === "pickup") {
        if (input.principal.role !== "requester" || row.requester_id !== input.principal.actorId ||
            row.leg_number !== 1 || !row.assigned_runner_id ||
            !hasGpsHandoverProximity(row, { now: input.now, target: "pickup" })) return null;
        return {
          missionId: input.missionId,
          legId: input.legId,
          releasingActorId: row.requester_id,
          receivingActorId: row.assigned_runner_id,
          purpose: input.purpose,
        };
      }

      if (input.purpose === "final_delivery") {
        if (input.principal.role !== "runner" || row.assigned_runner_id !== input.principal.actorId ||
            row.has_following_leg ||
            !hasGpsHandoverProximity(row, { now: input.now, target: "destination" })) {
          return null;
        }
        return {
          missionId: input.missionId,
          legId: input.legId,
          releasingActorId: row.assigned_runner_id,
          receivingActorId: row.requester_id,
          purpose: input.purpose,
        };
      }

      if (input.principal.role !== "runner" || row.assigned_runner_id !== input.principal.actorId ||
          !row.receiving_leg_id || row.receiving_leg_id !== input.receivingLegId ||
          !CUSTODY_CAPABLE_LEG_STATUSES.has(row.receiving_leg_status ?? "") || !row.receiving_runner_id ||
          row.receiving_runner_id === row.assigned_runner_id ||
          row.receiving_leg_number !== row.leg_number + 1) return null;

      return {
        missionId: input.missionId,
        legId: input.legId,
        receivingLegId: row.receiving_leg_id,
        releasingActorId: row.assigned_runner_id,
        receivingActorId: row.receiving_runner_id,
        purpose: input.purpose,
      };
    },
  };
}
