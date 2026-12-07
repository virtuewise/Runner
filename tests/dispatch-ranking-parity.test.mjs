import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { rankCandidates } from "../scripts/dispatch-ranking-reference.mjs";

const fixture = readFileSync(new URL("../fixtures/dispatch-ranking.tsv", import.meta.url), "utf8");
const rows = fixture.split(/\r?\n/).filter((line) => line && !line.startsWith("#")).map((line) => line.split("|"));
const requestRow = rows.find(([kind]) => kind === "request");
const request = {
  serviceWindowEndUnixSeconds: Number(requestRow[1]),
  maxDistanceMeters: Number(requestRow[2]),
  maxCandidates: Number(requestRow[3]),
};
const candidates = rows.filter(([kind]) => kind === "candidate").map((row) => ({
  runnerId: row[1],
  estimatedDistanceMeters: Number(row[2]),
  activeLegCount: Number(row[3]),
  capacity: Number(row[4]),
  reliabilityBasisPoints: Number(row[5]),
  availableUntilUnixSeconds: Number(row[6]),
}));
const expected = rows.filter(([kind]) => kind === "expected").map((row) => ({
  runnerId: row[1],
  score: Number(row[2]),
  estimatedDistanceMeters: Number(row[3]),
}));

test("JavaScript reference matches the shared Rust ranking fixture", () => {
  assert.deepEqual(rankCandidates(request, candidates), expected);
});

test("JavaScript reference rejects duplicate Runner identifiers", () => {
  assert.throws(() => rankCandidates(request, [candidates[0], candidates[0]]), /duplicate Runner/);
});

test("JavaScript reference rejects malformed candidate capacity", () => {
  assert.throws(() => rankCandidates(request, [{ ...candidates[0], capacity: 0 }]), /invalid attributes/);
});

test("JavaScript reference rejects unbounded output requests", () => {
  assert.throws(() => rankCandidates({ ...request, maxCandidates: 101 }, []), /invalid candidate ranking request/);
});
