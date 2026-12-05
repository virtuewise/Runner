import test from "node:test";
import assert from "node:assert/strict";
import { PostgresCustodyEvidenceQueries } from "../src/domain/mission/postgres-custody-evidence-queries.ts";

test("evidence read model requires authorized requester, assigned Runner or trust operator", async () => {
  const calls = [];
  const query = new PostgresCustodyEvidenceQueries({ async query(sql, values) {
    calls.push({ sql, values });
    if (sql.includes("from public.custody_handovers")) return { rows: [{ challenge_id: "challenge-1" }] };
    return { rows: [{
      id: "evidence-1", challenge_id: "challenge-1", evidence_type: "handover_photo",
      digest: "a".repeat(64), content_type: "image/jpeg", byte_size: 1024,
      captured_at: "2026-12-04T09:00:00.000Z", created_at: "2026-12-04T09:01:00.000Z",
    }] };
  } });
  const result = await query.listEvidence({
    principal: { actorId: "runner-1", role: "runner" }, challengeId: "challenge-1",
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].contentSha256, "a".repeat(64));
  assert.equal("storageRef" in result[0], false);
  assert.equal("downloadUrl" in result[0], false);
  assert.equal(calls.length, 2);
  assert.match(calls[0].sql, /\(l\.id = h\.from_leg_id or l\.id = h\.to_leg_id\)\s+and l\.assigned_runner_id = \$3/);
});

test("unauthorized evidence access returns null without querying evidence records", async () => {
  let evidenceRead = false;
  const query = new PostgresCustodyEvidenceQueries({ async query(sql) {
    if (sql.includes("from public.custody_handovers")) return { rows: [] };
    evidenceRead = true;
    return { rows: [] };
  } });
  const result = await query.listEvidence({
    principal: { actorId: "other-runner", role: "runner" }, challengeId: "challenge-1",
  });
  assert.equal(result, null);
  assert.equal(evidenceRead, false);
});

test("dispatcher role cannot read custody evidence", async () => {
  const query = new PostgresCustodyEvidenceQueries({ async query() {
    throw new Error("must not query");
  } });
  await assert.rejects(query.listEvidence({
    principal: { actorId: "dispatcher-1", role: "dispatcher" }, challengeId: "challenge-1",
  }), /Invalid custody evidence query/);
});
