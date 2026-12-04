import test from "node:test";
import assert from "node:assert/strict";
import { recordCustodyEvidence } from "../src/domain/mission/custody.ts";

const base = {
  evidenceId: "evidence-1",
  challengeId: "challenge-1",
  missionId: "mission-1",
  legId: "leg-1",
  actorId: "runner-1",
  evidenceType: "handover_photo",
  storageRef: "custody/challenge-1/evidence-1",
  contentSha256: "a".repeat(64),
  contentType: "image/jpeg",
  byteSize: 1024,
  capturedAt: "2026-12-04T09:00:00.000Z",
  now: "2026-12-04T09:01:00.000Z",
  idempotencyKey: "evidence-attach-1",
};

function fakeRepository(outcome = "created") {
  const records = [];
  const events = [];
  return {
    records, events,
    async transaction(work) {
      return work({
        async appendEvidence(evidence) {
          records.push(evidence);
          return outcome;
        },
        async appendCustodyEvent(event) { events.push(event); },
      });
    },
  };
}

test("records only safe metadata and appends one auditable custody event", async () => {
  const repository = fakeRepository();
  const result = await recordCustodyEvidence({ ...base, repository });
  assert.equal(result.ok, true);
  assert.equal(result.replayed, false);
  assert.equal(result.evidence.id, "evidence-1");
  assert.equal(repository.records[0].contentSha256, "a".repeat(64));
  assert.equal(repository.records[0].storageRef, "custody/challenge-1/evidence-1");
  assert.equal(repository.events.length, 1);
  assert.equal(repository.events[0].type, "custody.evidence_attached");
  assert.equal(repository.events[0].evidenceId, "evidence-1");
  assert.equal("storageRef" in result.evidence, false);
});

test("idempotent evidence replay does not append a duplicate event", async () => {
  const repository = fakeRepository("replayed");
  const result = await recordCustodyEvidence({ ...base, repository });
  assert.equal(result.ok, true);
  assert.equal(result.replayed, true);
  assert.equal(repository.events.length, 0);
});

test("repository authorization and challenge-state failures are returned explicitly", async () => {
  for (const [outcome, reason] of [
    ["not_found", "NOT_FOUND"],
    ["forbidden", "FORBIDDEN"],
    ["not_active", "NOT_ACTIVE"],
    ["conflict", "CONFLICT"],
  ]) {
    const result = await recordCustodyEvidence({ ...base, repository: fakeRepository(outcome) });
    assert.deepEqual(result, { ok: false, reason });
  }
});

test("rejects public URLs, traversal paths, invalid digests, unsupported types and oversized evidence", async () => {
  const invalid = [
    { storageRef: "https://public.example/evidence.jpg" },
    { storageRef: "custody/../secret" },
    { contentSha256: "not-a-digest" },
    { contentType: "text/plain" },
    { evidenceType: "unknown" },
    { byteSize: 20 * 1024 * 1024 + 1 },
    { byteSize: 0 },
  ];
  for (const override of invalid) {
    await assert.rejects(recordCustodyEvidence({
      ...base, ...override, repository: fakeRepository(),
    }), /Invalid custody evidence metadata/);
  }
});

test("rejects evidence captured outside the upload freshness bounds", async () => {
  await assert.rejects(recordCustodyEvidence({
    ...base, capturedAt: "2026-12-03T00:00:00.000Z", repository: fakeRepository(),
  }), /Invalid custody evidence metadata/);
  await assert.rejects(recordCustodyEvidence({
    ...base, capturedAt: "2026-12-04T09:04:00.000Z", repository: fakeRepository(),
  }), /Invalid custody evidence metadata/);
});
