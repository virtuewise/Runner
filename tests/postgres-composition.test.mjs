import test from "node:test";
import assert from "node:assert/strict";
import { createRunnerPostgresComposition } from "../src/server/postgres-composition.ts";

test("PostgreSQL composition wires built-in repositories and keeps provider policies explicit", () => {
  const pool = {
    async query() { return { rows: [], rowCount: 0 }; },
    async connect() {
      return {
        async query() { return { rows: [], rowCount: 0 }; },
        release() {},
      };
    },
  };
  const pricingPolicy = () => ({ version: "test-policy" });
  const estimateDistanceMetres = async () => 1_000;
  const screenManifest = async () => true;
  const composition = createRunnerPostgresComposition(pool, {
    mission: {
      pricingPolicy,
      estimateDistanceMetres,
      screenManifest,
      pricingServiceActorId: "pricing-service",
    },
  });

  assert.ok(composition.missionApi.repository);
  assert.equal(composition.missionApi.pricingPolicy, pricingPolicy);
  assert.equal(composition.missionApi.estimateDistanceMetres, estimateDistanceMetres);
  assert.equal(composition.missionApi.screenManifest, screenManifest);
  assert.ok(composition.operationsApi.executionRepository);
  assert.ok(composition.operationsApi.availabilityRepository);
  assert.ok(composition.operationsApi.incidentRepository);
  assert.equal(typeof composition.operationsApi.incidentTimeline, "function");
  assert.ok(composition.operationsApi.queries);
  assert.ok(composition.custodyApi.authorization);
  assert.ok(composition.custodyApi.repository);
  assert.ok(composition.custodyApi.crypto);
  assert.ok(composition.custodyEvidenceQueries);
  assert.ok(composition.outboxStore);
  assert.ok(composition.outboxOperationsStore);
});
