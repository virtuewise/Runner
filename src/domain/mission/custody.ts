export interface CustodyChallenge {
  readonly id: string; readonly missionId: string; readonly legId: string; readonly receivingLegId?: string;
  readonly releasingActorId: string; readonly receivingActorId: string;
  readonly purpose: "pickup" | "relay_handover" | "final_delivery"; readonly tokenHash: string;
  readonly expiresAt: string; readonly status: "pending" | "confirmed" | "expired" | "invalidated" | "disputed";
  readonly releaseConfirmedAt?: string; readonly receiveConfirmedAt?: string; readonly version: number;
}
export type CustodyEvidenceType = "handover_photo" | "package_condition" | "seal_scan" | "signature" | "operator_note";
export interface CustodyEvidenceRecord {
  readonly id: string;
  readonly challengeId: string;
  readonly missionId: string;
  readonly legId: string;
  readonly actorId: string;
  readonly evidenceType: CustodyEvidenceType;
  readonly storageRef: string;
  readonly contentSha256: string;
  readonly contentType: "image/jpeg" | "image/png" | "application/pdf" | "application/octet-stream";
  readonly byteSize: number;
  readonly capturedAt: string;
  readonly createdAt: string;
  readonly idempotencyKey: string;
}
export interface CustodyTransaction {
  createChallenge(challenge: CustodyChallenge): Promise<void>;
  appendEvidence(evidence: CustodyEvidenceRecord): Promise<"created" | "replayed" | "not_found" | "forbidden" | "not_active" | "conflict">;
  loadChallengeForUpdate(challengeId: string): Promise<CustodyChallenge | null>;
  saveChallenge(challenge: CustodyChallenge, expectedVersion: number): Promise<boolean>;
  completeHandover(challenge: CustodyChallenge, occurredAt: string, actorId: string): Promise<void>;
  expireChallenges(now: string, limit: number): Promise<readonly CustodyChallenge[]>;
  appendCustodyEvent(input: { readonly challengeId: string; readonly missionId: string; readonly legId: string;
    readonly actorId: string; readonly type: "custody.challenge_issued" | "custody.evidence_attached" | "custody.release_confirmed" |
      "custody.receive_confirmed" | "custody.handover_confirmed" | "custody.challenge_invalidated" | "custody.challenge_expired";
    readonly occurredAt: string; readonly evidenceId?: string; readonly evidenceType?: CustodyEvidenceType }): Promise<void>;
}
export interface CustodyRepository { transaction<T>(work: (tx: CustodyTransaction) => Promise<T>): Promise<T>; }
export interface CustodyCrypto {
  randomToken(bytes: number): string;
  hashToken(token: string): Promise<string>;
  equalDigest(leftHex: string, rightHex: string): boolean;
}
export type CustodyResult = { readonly ok: true; readonly challenge: CustodyChallenge; readonly plaintextToken?: string } |
  { readonly ok: false; readonly reason: "NOT_FOUND" | "FORBIDDEN" | "EXPIRED" | "REPLAYED" | "INVALID_TOKEN" | "CONFLICT" };

export async function issueCustodyChallenge(input: {
  readonly repository: CustodyRepository; readonly crypto: CustodyCrypto; readonly challengeId: string;
  readonly missionId: string; readonly legId: string; readonly receivingLegId?: string; readonly releasingActorId: string; readonly receivingActorId: string;
  readonly purpose: CustodyChallenge["purpose"]; readonly now: string; readonly ttlSeconds: number;
}): Promise<CustodyResult> {
  const now = Date.parse(input.now);
  if (!Number.isFinite(now) || !input.challengeId || !input.missionId || !input.legId ||
      !input.releasingActorId || !input.receivingActorId || input.releasingActorId === input.receivingActorId ||
      (input.purpose === "relay_handover" && !input.receivingLegId) ||
      (input.receivingLegId && input.receivingLegId === input.legId) ||
      (input.purpose !== "relay_handover" && input.receivingLegId) ||
      !Number.isSafeInteger(input.ttlSeconds) || input.ttlSeconds < 30 || input.ttlSeconds > 900)
    throw new Error("Invalid custody challenge request");
  const plaintextToken = input.crypto.randomToken(32);
  if (!plaintextToken || plaintextToken.length < 64) throw new Error("Custody token source did not return sufficient entropy");
  const tokenHash = await input.crypto.hashToken(plaintextToken);
  if (!/^[a-f0-9]{64}$/i.test(tokenHash)) throw new Error("Custody token digest must be a SHA-256 hex value");
  const challenge: CustodyChallenge = { id: input.challengeId, missionId: input.missionId, legId: input.legId,
    releasingActorId: input.releasingActorId, receivingActorId: input.receivingActorId,
    ...(input.receivingLegId ? { receivingLegId: input.receivingLegId } : {}), purpose: input.purpose,
    tokenHash, expiresAt: new Date(now + input.ttlSeconds * 1000).toISOString(), status: "pending", version: 1 };
  await input.repository.transaction(async (tx) => {
    await tx.createChallenge(challenge);
    await tx.appendCustodyEvent({ challengeId: challenge.id, missionId: challenge.missionId, legId: challenge.legId,
      actorId: challenge.releasingActorId, type: "custody.challenge_issued", occurredAt: input.now });
  });
  return { ok: true, challenge: { ...challenge, tokenHash: "[redacted]" }, plaintextToken };
}

/** Both parties authenticate against the same challenge; repository row-lock/CAS makes replay atomic. */
export async function confirmCustody(input: {
  readonly repository: CustodyRepository; readonly crypto: CustodyCrypto; readonly challengeId: string;
  readonly actorId: string; readonly token: string; readonly now: string;
}): Promise<CustodyResult> {
  const now = Date.parse(input.now);
  if (!Number.isFinite(now) || !input.challengeId || !input.actorId || !input.token || input.token.length > 512)
    throw new Error("Invalid custody confirmation");
  const suppliedHash = await input.crypto.hashToken(input.token);
  try {
    return await input.repository.transaction(async (tx) => {
    const challenge = await tx.loadChallengeForUpdate(input.challengeId);
    if (!challenge) return { ok: false, reason: "NOT_FOUND" };
    if (input.actorId !== challenge.releasingActorId && input.actorId !== challenge.receivingActorId)
      return { ok: false, reason: "FORBIDDEN" };
    if (challenge.status !== "pending") return { ok: false, reason: "REPLAYED" };
    if (Date.parse(challenge.expiresAt) <= now) {
      const expired: CustodyChallenge = { ...challenge, status: "expired", version: challenge.version + 1 };
      if (!await tx.saveChallenge(expired, challenge.version)) return { ok: false, reason: "CONFLICT" };
      await tx.appendCustodyEvent({ challengeId: challenge.id, missionId: challenge.missionId, legId: challenge.legId,
        actorId: "00000000-0000-0000-0000-000000000000", type: "custody.challenge_expired", occurredAt: input.now });
      return { ok: false, reason: "EXPIRED" };
    }
    if ((input.actorId === challenge.releasingActorId && challenge.releaseConfirmedAt) ||
        (input.actorId === challenge.receivingActorId && challenge.receiveConfirmedAt))
      return { ok: false, reason: "REPLAYED" };
    if (!input.crypto.equalDigest(challenge.tokenHash, suppliedHash)) return { ok: false, reason: "INVALID_TOKEN" };
    const next: CustodyChallenge = input.actorId === challenge.releasingActorId
      ? { ...challenge, releaseConfirmedAt: challenge.releaseConfirmedAt ?? input.now, version: challenge.version + 1 }
      : { ...challenge, receiveConfirmedAt: challenge.receiveConfirmedAt ?? input.now, version: challenge.version + 1 };
    const complete = Boolean(next.releaseConfirmedAt && next.receiveConfirmedAt);
    const saved: CustodyChallenge = complete ? { ...next, status: "confirmed" } : next;
    if (!await tx.saveChallenge(saved, challenge.version)) return { ok: false, reason: "CONFLICT" };
    await tx.appendCustodyEvent({ challengeId: challenge.id, missionId: challenge.missionId, legId: challenge.legId,
      actorId: input.actorId, type: complete ? "custody.handover_confirmed" :
        input.actorId === challenge.releasingActorId ? "custody.release_confirmed" : "custody.receive_confirmed",
      occurredAt: input.now });
    if (complete) await tx.completeHandover(saved, input.now, input.actorId);
    return { ok: true, challenge: { ...saved, tokenHash: "[redacted]" } };
    });
  } catch (error) {
    if (error instanceof Error && error.message === "CUSTODY_GPS_PROOF_REQUIRED")
      return { ok: false, reason: "CONFLICT" };
    throw error;
  }
}


/** Scheduled cleanup: expire stale pending challenges so they cannot block a fresh handover. */
export async function expireCustodyChallenges(input: {
  readonly repository: CustodyRepository; readonly now: string; readonly batchSize?: number;
}): Promise<number> {
  const now = Date.parse(input.now), limit = input.batchSize ?? 100;
  if (!Number.isFinite(now) || !Number.isSafeInteger(limit) || limit < 1 || limit > 1000)
    throw new Error("Invalid custody expiry batch");
  return input.repository.transaction(async (tx) => {
    const expired = await tx.expireChallenges(input.now, limit);
    for (const challenge of expired) await tx.appendCustodyEvent({ challengeId: challenge.id,
      missionId: challenge.missionId, legId: challenge.legId,
      actorId: "00000000-0000-0000-0000-000000000000", type: "custody.challenge_expired", occurredAt: input.now });
    return expired.length;
  });
}

export type CustodyEvidenceResult =
  | { readonly ok: true; readonly replayed: boolean; readonly evidence: {
      readonly id: string; readonly challengeId: string; readonly evidenceType: CustodyEvidenceType;
      readonly capturedAt: string; readonly createdAt: string;
    } }
  | { readonly ok: false; readonly reason: "NOT_FOUND" | "FORBIDDEN" | "NOT_ACTIVE" | "CONFLICT" };

const allowedEvidenceTypes = new Set<CustodyEvidenceType>([
  "handover_photo", "package_condition", "seal_scan", "signature", "operator_note",
]);
const allowedEvidenceContentTypes = new Set([
  "image/jpeg", "image/png", "application/pdf", "application/octet-stream",
]);

/**
 * Records metadata only after a trusted private-storage adapter has verified the uploaded object
 * and its SHA-256 digest. Raw bytes and public URLs never enter the mission database.
 */
export async function recordCustodyEvidence(input: {
  readonly repository: CustodyRepository;
  readonly evidenceId: string;
  readonly challengeId: string;
  readonly missionId: string;
  readonly legId: string;
  readonly actorId: string;
  readonly evidenceType: CustodyEvidenceType;
  readonly storageRef: string;
  readonly contentSha256: string;
  readonly contentType: CustodyEvidenceRecord["contentType"];
  readonly byteSize: number;
  readonly capturedAt: string;
  readonly now: string;
  readonly idempotencyKey: string;
}): Promise<CustodyEvidenceResult> {
  const now = Date.parse(input.now), capturedAt = Date.parse(input.capturedAt);
  if (!Number.isFinite(now) || !Number.isFinite(capturedAt) || !input.evidenceId ||
      !input.challengeId || !input.missionId || !input.legId || !input.actorId ||
      !input.idempotencyKey || input.idempotencyKey.length > 128 ||
      !/^[A-Za-z0-9][A-Za-z0-9/_-]{0,511}$/.test(input.storageRef) ||
      input.storageRef.includes("..") || !/^[a-f0-9]{64}$/i.test(input.contentSha256) ||
      !allowedEvidenceTypes.has(input.evidenceType) || !allowedEvidenceContentTypes.has(input.contentType) ||
      !Number.isSafeInteger(input.byteSize) || input.byteSize < 1 || input.byteSize > 20 * 1024 * 1024 ||
      capturedAt > now + 2 * 60_000 || capturedAt < now - 24 * 60 * 60_000) {
    throw new Error("Invalid custody evidence metadata");
  }
  const evidence: CustodyEvidenceRecord = {
    id: input.evidenceId, challengeId: input.challengeId, missionId: input.missionId,
    legId: input.legId, actorId: input.actorId, evidenceType: input.evidenceType,
    storageRef: input.storageRef, contentSha256: input.contentSha256.toLowerCase(),
    contentType: input.contentType, byteSize: input.byteSize,
    capturedAt: input.capturedAt, createdAt: input.now, idempotencyKey: input.idempotencyKey,
  };
  return input.repository.transaction(async tx => {
    const outcome = await tx.appendEvidence(evidence);
    if (outcome === "not_found" || outcome === "forbidden" ||
        outcome === "not_active" || outcome === "conflict") {
      return { ok: false, reason: outcome === "not_found" ? "NOT_FOUND" :
        outcome === "forbidden" ? "FORBIDDEN" :
          outcome === "not_active" ? "NOT_ACTIVE" : "CONFLICT" };
    }
    if (outcome === "created") {
      await tx.appendCustodyEvent({
        challengeId: evidence.challengeId, missionId: evidence.missionId, legId: evidence.legId,
        actorId: evidence.actorId, type: "custody.evidence_attached", occurredAt: input.now,
        evidenceId: evidence.id, evidenceType: evidence.evidenceType,
      });
    }
    return {
      ok: true, replayed: outcome === "replayed",
      evidence: {
        id: evidence.id, challengeId: evidence.challengeId, evidenceType: evidence.evidenceType,
        capturedAt: evidence.capturedAt, createdAt: evidence.createdAt,
      },
    };
  });
}
