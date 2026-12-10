import test from "node:test";
import assert from "node:assert/strict";
import { createPostgresCustodyAuthorization } from "../src/api/postgres-custody-authorization.ts";

const now = "2026-12-10T08:00:00.000Z";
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
  requester_id: "requester-1", mission_status: "in_custody", leg_id: "leg-1",
  leg_number: 1, leg_status: "assigned", assigned_runner_id: "runner-1",
  receiving_leg_id: null, receiving_leg_number: null, receiving_leg_status: null,
  receiving_runner_id: null, has_following_leg: false,
  origin_latitude: -26.2041, origin_longitude: 28.0473,
  destination_latitude: -26.1076, destination_longitude: 28.0567,
  location_sharing_enabled: true, location_latitude: -26.2041, location_longitude: 28.0473,
  location_accuracy_metres: 12, location_captured_at: now,
  location_expires_at: "2026-12-10T08:05:00.000Z",
};

test("pickup custody authorization derives participants and requires fresh GPS at pickup", async () => {
  const { pool, calls } = fakePool(baseRow);
  const result = await createPostgresCustodyAuthorization(pool).authorizeIssue({
    principal: { actorId: "requester-1", role: "requester" }, missionId: "mission-1",
    legId: "leg-1", purpose: "pickup", now,
  });
  assert.deepEqual(result, {
    missionId: "mission-1", legId: "leg-1", releasingActorId: "requester-1",
    receivingActorId: "runner-1", purpose: "pickup",
  });
  assert.deepEqual(calls[0].values, ["mission-1", "leg-1", null]);
  assert.match(calls[0].sql, /runner_location_sharing/);
  assert.match(calls[0].sql, /runner_location_snapshots/);
});

test("final delivery can only be issued by the assigned Runner inside the destination geofence", async () => {
  const row = { ...baseRow, leg_number: 2, location_latitude: -26.1076, location_longitude: 28.0567 };
  const result = await createPostgresCustodyAuthorization(fakePool(row).pool).authorizeIssue({
    principal: { actorId: "runner-1", role: "runner" }, missionId: "mission-1",
    legId: "leg-1", purpose: "final_delivery", now,
  });
  assert.deepEqual(result, {
    missionId: "mission-1", legId: "leg-1", releasingActorId: "runner-1",
    receivingActorId: "requester-1", purpose: "final_delivery",
  });
});

test("unassigned actors and mismatched mission owners cannot issue custody challenges", async () => {
  const authorization = createPostgresCustodyAuthorization(fakePool(baseRow).pool);
  assert.equal(await authorization.authorizeIssue({
    principal: { actorId: "runner-2", role: "runner" }, missionId: "mission-1",
    legId: "leg-1", purpose: "final_delivery", now,
  }), null);
  assert.equal(await authorization.authorizeIssue({
    principal: { actorId: "requester-2", role: "requester" }, missionId: "mission-1",
    legId: "leg-1", purpose: "pickup", now,
  }), null);
});

test("relay handover requires consecutive assigned legs and distinct authenticated Runners", async () => {
  const relayRow = { ...baseRow, receiving_leg_id: "leg-2", receiving_leg_number: 2,
    receiving_leg_status: "assigned", receiving_runner_id: "runner-2", has_following_leg: true };
  const authorization = createPostgresCustodyAuthorization(fakePool(relayRow).pool);
  assert.deepEqual(await authorization.authorizeIssue({
    principal: { actorId: "runner-1", role: "runner" }, missionId: "mission-1",
    legId: "leg-1", receivingLegId: "leg-2", purpose: "relay_handover", now,
  }), {
    missionId: "mission-1", legId: "leg-1", receivingLegId: "leg-2",
    releasingActorId: "runner-1", receivingActorId: "runner-2", purpose: "relay_handover",
  });
  assert.equal(await authorization.authorizeIssue({
    principal: { actorId: "runner-1", role: "runner" }, missionId: "mission-1",
    legId: "leg-1", receivingLegId: "leg-2", purpose: "final_delivery", now,
  }), null);
  assert.equal(await authorization.authorizeIssue({
    principal: { actorId: "runner-1", role: "runner" }, missionId: "mission-1",
    legId: "leg-1", receivingLegId: "leg-3", purpose: "relay_handover", now,
  }), null);
});

test("custody authorization fails closed for terminal missions and non-assigned legs", async () => {
  const terminal = createPostgresCustodyAuthorization(fakePool({ ...baseRow, mission_status: "safety_hold" }).pool);
  const openLeg = createPostgresCustodyAuthorization(fakePool({ ...baseRow, leg_status: "open" }).pool);
  const input = { principal: { actorId: "runner-1", role: "runner" }, missionId: "mission-1",
    legId: "leg-1", purpose: "final_delivery", now };
  assert.equal(await terminal.authorizeIssue(input), null);
  assert.equal(await openLeg.authorizeIssue(input), null);
});

test("pickup and final delivery reject relay-only leg input", async () => {
  assert.equal(await createPostgresCustodyAuthorization(fakePool(baseRow).pool).authorizeIssue({
    principal: { actorId: "requester-1", role: "requester" }, missionId: "mission-1",
    legId: "leg-1", receivingLegId: "leg-2", purpose: "pickup", now,
  }), null);
});

test("pickup is restricted to the first leg and final delivery to the last leg", async () => {
  const middleLegPickup = createPostgresCustodyAuthorization(fakePool({
    ...baseRow, leg_number: 2,
  }).pool);
  const firstLegFinal = createPostgresCustodyAuthorization(fakePool({
    ...baseRow, has_following_leg: true,
  }).pool);
  assert.equal(await middleLegPickup.authorizeIssue({
    principal: { actorId: "requester-1", role: "requester" }, missionId: "mission-1",
    legId: "leg-2", purpose: "pickup", now,
  }), null);
  assert.equal(await firstLegFinal.authorizeIssue({
    principal: { actorId: "runner-1", role: "runner" }, missionId: "mission-1",
    legId: "leg-1", purpose: "final_delivery", now,
  }), null);
});

test("custody authorization permits every active custody-capable leg state", async () => {
  for (const legStatus of ["assigned", "runner_en_route", "at_pickup", "in_custody", "en_route_to_handover", "handover_pending"]) {
    const row = { ...baseRow, leg_status: legStatus, leg_number: 2,
      location_latitude: -26.1076, location_longitude: 28.0567 };
    const result = await createPostgresCustodyAuthorization(fakePool(row).pool).authorizeIssue({
      principal: { actorId: "runner-1", role: "runner" }, missionId: "mission-1",
      legId: "leg-1", purpose: "final_delivery", now,
    });
    assert.ok(result, "custody-capable leg state should be accepted: " + legStatus);
  }
});

test("pickup and final delivery require active consent, a fresh accurate fix and the correct physical waypoint", async () => {
  const input = { principal: { actorId: "requester-1", role: "requester" },
    missionId: "mission-1", legId: "leg-1", purpose: "pickup", now };
  for (const row of [
    { ...baseRow, location_sharing_enabled: false },
    { ...baseRow, location_expires_at: now },
    { ...baseRow, location_captured_at: "2026-12-10T07:57:59.999Z" },
    { ...baseRow, location_accuracy_metres: 51 },
    { ...baseRow, location_latitude: -26.2100 },
    { ...baseRow, origin_latitude: null },
  ]) {
    assert.equal(await createPostgresCustodyAuthorization(fakePool(row).pool).authorizeIssue(input), null);
  }
});

test("final delivery GPS is checked against the destination rather than the pickup", async () => {
  const row = { ...baseRow, leg_number: 2, location_latitude: -26.2041, location_longitude: 28.0473 };
  assert.equal(await createPostgresCustodyAuthorization(fakePool(row).pool).authorizeIssue({
    principal: { actorId: "runner-1", role: "runner" }, missionId: "mission-1",
    legId: "leg-1", purpose: "final_delivery", now,
  }), null);
});
