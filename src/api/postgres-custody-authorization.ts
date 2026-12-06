import type { CustodyChallenge } from "../domain/mission/custody.ts";
import type { OperationsPrincipal } from "../domain/mission/network-operations-queries.ts";
import type { AuthorizedCustodyIssue, CustodyAuthorization } from "./custody-handlers.ts";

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

/**
 * Resolves custody participants from persisted mission ownership and leg assignments.
 * Request bodies never choose the receiving actor; it is always read from PostgreSQL.
 */
export function createPostgresCustodyAuthorization(
  pool: CustodyAuthorizationPool,
): CustodyAuthorization {
  return {
    async authorizeIssue(input): Promise<AuthorizedCustodyIssue | null> {
      if (
        (input.purpose === "relay_handover" && !input.receivingLegId) ||
        (input.purpose !== "relay_handover" && input.receivingLegId !== undefined)
      ) return null;

      const result = await pool.query<CustodyAuthorizationRow>(
        "SELECT m.requester_id, m.status AS mission_status, " +
        "l.id AS leg_id, l.leg_number, l.status AS leg_status, l.assigned_runner_id, " +
        "rl.id AS receiving_leg_id, rl.leg_number AS receiving_leg_number, " +
        "rl.status AS receiving_leg_status, rl.assigned_runner_id AS receiving_runner_id, " +
        "EXISTS (SELECT 1 FROM public.mission_legs next_leg WHERE next_leg.mission_id = m.id " +
        "AND next_leg.leg_number > l.leg_number) AS has_following_leg " +
        "FROM public.missions m " +
        "JOIN public.mission_legs l ON l.mission_id = m.id " +
        "LEFT JOIN public.mission_legs rl ON rl.id = $3 AND rl.mission_id = m.id " +
        "WHERE m.id = $1 AND l.id = $2",
        [input.missionId, input.legId, input.receivingLegId ?? null],
      );
      const row = result.rows[0];
      if (!row || TERMINAL_MISSION_STATUSES.has(row.mission_status) || !CUSTODY_CAPABLE_LEG_STATUSES.has(row.leg_status)) {
        return null;
      }

      if (input.purpose === "pickup") {
        if (input.principal.role !== "requester" || row.requester_id !== input.principal.actorId ||
            row.leg_number !== 1 || !row.assigned_runner_id) return null;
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
            row.has_following_leg) {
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
