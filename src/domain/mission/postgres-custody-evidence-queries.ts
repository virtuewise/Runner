import type { OperationsPrincipal } from "./network-operations-queries.ts";
import type { CustodyEvidenceType } from "./custody.ts";

interface QueryResult<Row> { readonly rows: readonly Row[]; }
export interface CustodyEvidenceReadPool {
  query<Row = Record<string, unknown>>(sql: string, values?: unknown[]): Promise<QueryResult<Row>>;
}

export interface CustodyEvidenceView {
  readonly evidenceId: string;
  readonly challengeId: string;
  readonly evidenceType: CustodyEvidenceType;
  readonly contentSha256: string;
  readonly contentType: string;
  readonly byteSize: number;
  readonly capturedAt: string;
  readonly createdAt: string;
}

/** Evidence metadata only. Private object keys and download URLs are never returned. */
export class PostgresCustodyEvidenceQueries {
  private readonly pool: CustodyEvidenceReadPool;

  constructor(pool: CustodyEvidenceReadPool) {
    this.pool = pool;
  }

  async listEvidence(input: {
    readonly principal: OperationsPrincipal;
    readonly challengeId: string;
  }): Promise<readonly CustodyEvidenceView[] | null> {
    if (!input.challengeId || !input.principal.actorId ||
        !["requester", "runner", "trust_operator"].includes(input.principal.role)) {
      throw new Error("Invalid custody evidence query");
    }
    const access = await this.pool.query<{ challenge_id: string }>(`select h.challenge_id
      from public.custody_handovers h
      join public.missions m on m.id = h.mission_id
      where h.challenge_id = $1 and (
        $2 = 'trust_operator'
        or ($2 = 'requester' and m.requester_id = $3)
        or ($2 = 'runner' and exists (
          select 1 from public.mission_legs l
          where (l.id = h.from_leg_id or l.id = h.to_leg_id)
            and l.assigned_runner_id = $3
        ))
      )`, [input.challengeId, input.principal.role, input.principal.actorId]);
    if (!access.rows.length) return null;

    const result = await this.pool.query<{
      id: string; challenge_id: string; evidence_type: CustodyEvidenceType;
      digest: string; content_type: string; byte_size: number;
      captured_at: Date | string; created_at: Date | string;
    }>(`select id,challenge_id,evidence_type,encode(content_sha256,'hex') as digest,
        content_type,byte_size,captured_at,created_at
      from public.custody_evidence_records
      where challenge_id = $1
      order by created_at asc,id asc`, [input.challengeId]);
    return result.rows.map(row => ({
      evidenceId: row.id,
      challengeId: row.challenge_id,
      evidenceType: row.evidence_type,
      contentSha256: row.digest,
      contentType: row.content_type,
      byteSize: Number(row.byte_size),
      capturedAt: row.captured_at instanceof Date
        ? row.captured_at.toISOString()
        : new Date(row.captured_at).toISOString(),
      createdAt: row.created_at instanceof Date
        ? row.created_at.toISOString()
        : new Date(row.created_at).toISOString(),
    }));
  }
}
