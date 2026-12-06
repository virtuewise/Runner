import test from "node:test";
import assert from "node:assert/strict";
import { createPostgresCustodyAuthorization } from "../src/api/postgres-custody-authorization.ts";

function fakePool(row) {
  const calls = [];
  return {
    calls,
    pool: {
      async query(sql, values) {
        calls.push({ sql, values });
        return { rows: row ? [row] : [] };
      },
    },
  };
}

const baseRow = {
  requester_id: "requester-1",
  mission_status: "in_custody",
  leg_id: "leg-1",
  leg_number: 1,
  leg_status: "assigned",
  assigned_runner_id: "runner-1",
  receiving_leg_id: null,
  receiving_leg_number: null,
  receiving_leg_status: null,
  receiving_runner_id: null,
  has_following_leg: false,
};

test("pickup custody authorization derives the assigned Runner from PostgreSQL", async () => {
  const { pool, calls } = fakePool(baseRow);
  const authorization = createPostgresCustodyAuthorization(pool);
  const result = await authorization.authorizeIssue({
    principal: { actorId: "requester-1", role: "requester" },
    missionId: "mission-1",
    legId: "leg-1",
    purpose: "pickup",
  });
  assert.deepEqual(result, {
    missionId: "mission-1",
    legId: "leg-1",
    releasingActorId: "requester-1",
    receivingActorId: "runner-1",
    purpose: "pickup",
  });
  assert.deepEqual(calls[0].values, ["mission-1", "leg-1", null]);
});

test("final delivery can only be issued by the Runner assigned to the leg", async () => {
  const authorization = createPostgresCustodyAuthorization(fakePool(baseRow).pool);
  const result = await authorization.authorizeIssue({
    principal: { actorId: "runner-1", role: "runner" },
    missionId: "mission-1",
    legId: "leg-1",
    purpose: "final_delivery",
  });
  assert.deepEqual(result, {
    missionId: "mission-1",
    legId: "leg-1",
    releasingActorId: "runner-1",
    receivingActorId: "requester-1",
    purpose: "final_delivery",
  });
});

test("unassigned actors and mismatched mission owners cannot issue custody challenges", async () => {
  const authorization = createPostgresCustodyAuthorization(fakePool(baseRow).pool);
  assert.equal(await authorization.authorizeIssue({
    principal: { actorId: "runner-2", role: "runner" }, missionId: "mission-1", legId: "leg-1", purpose: "final_delivery",
  }), null);
  assert.equal(await authorization.authorizeIssue({
    principal: { actorId: "requester-2", role: "requester" }, missionId: "mission-1", legId: "leg-1", purpose: "pickup",
  }), null);
});

test("relay handover requires consecutive assigned legs and distinct authenticated Runners", async () => {
  const relayRow = {
    ...baseRow,
    receiving_leg_id: "leg-2",
    receiving_leg_number: 2,
    receiving_leg_status: "assigned",
    receiving_runner_id: "runner-2",
    has_following_leg: true,
  };
  const authorization = createPostgresCustodyAuthorization(fakePool(relayRow).pool);
  const result = await authorization.authorizeIssue({
    principal: { actorId: "runner-1", role: "runner" },
    missionId: "mission-1",
    legId: "leg-1",
    receivingLegId: "leg-2",
    purpose: "relay_handover",
  });
  assert.deepEqual(result, {
    missionId: "mission-1",
    legId: "leg-1",
    receivingLegId: "leg-2",
    releasingActorId: "runner-1",
    receivingActorId: "runner-2",
    purpose: "relay_handover",
  });
  assert.equal(await authorization.authorizeIssue({
    principal: { actorId: "runner-1", role: "runner" },
    missionId: "mission-1",
    legId: "leg-1",
    receivingLegId: "leg-2",
    purpose: "final_delivery",
  }), null);
  assert.equal(await authorization.authorizeIssue({
    principal: { actorId: "runner-1", role: "runner" },
    missionId: "mission-1",
    legId: "leg-1",
    receivingLegId: "leg-3",
    purpose: "relay_handover",
  }), null);
});

test("custody authorization fails closed for terminal missions and non-assigned legs", async () => {
  const terminal = createPostgresCustodyAuthorization(fakePool({ ...baseRow, mission_status: "safety_hold" }).pool);
  const openLeg = createPostgresCustodyAuthorization(fakePool({ ...baseRow, leg_status: "open" }).pool);
  const principal = { actorId: "runner-1", role: "runner" };
  const input = { principal, missionId: "mission-1", legId: "leg-1", purpose: "final_delivery" };
  assert.equal(await terminal.authorizeIssue(input), null);
  assert.equal(await openLeg.authorizeIssue(input), null);
});

test("pickup and final delivery reject relay-only leg input", async () => {
  const authorization = createPostgresCustodyAuthorization(fakePool(baseRow).pool);
  assert.equal(await authorization.authorizeIssue({
    principal: { actorId: "requester-1", role: "requester" },
    missionId: "mission-1", legId: "leg-1", receivingLegId: "leg-2", purpose: "pickup",
  }), null);
});

test("pickup is restricted to the first leg and final delivery to the last leg", async () => {
  const middleLegPickup = createPostgresCustodyAuthorization(fakePool({
    ...baseRow, leg_number: 2, has_following_leg: false,
  }).pool);
  const firstLegFinal = createPostgresCustodyAuthorization(fakePool({
    ...baseRow, has_following_leg: true,
  }).pool);
  assert.equal(await middleLegPickup.authorizeIssue({
    principal: { actorId: "requester-1", role: "requester" },
    missionId: "mission-1", legId: "leg-2", purpose: "pickup",
  }), null);
  assert.equal(await firstLegFinal.authorizeIssue({
    principal: { actorId: "runner-1", role: "runner" },
    missionId: "mission-1", legId: "leg-1", purpose: "final_delivery",
  }), null);
});

test("custody authorization permits every active custody-capable leg state", async () => {
  for (const legStatus of ["assigned", "runner_en_route", "at_pickup", "in_custody", "en_route_to_handover", "handover_pending"]) {
    const authorization = createPostgresCustodyAuthorization(fakePool({ ...baseRow, leg_status: legStatus }).pool);
    const result = await authorization.authorizeIssue({
      principal: { actorId: "runner-1", role: "runner" },
      missionId: "mission-1", legId: "leg-1", purpose: "final_delivery",
    });
    assert.ok(result, "custody-capable leg state should be accepted: " + legStatus);
  }
});
