import test from "node:test";
import assert from "node:assert/strict";
import {
  HANDOVER_GEOFENCE_MAX_ACCURACY_METRES,
  HANDOVER_GEOFENCE_RADIUS_METRES,
  validateHandoverGeofence,
} from "../src/domain/mission/handover-geofence.ts";

const now = "2026-12-10T08:00:00.000Z";
const base = {
  targetLatitude: -26.2041,
  targetLongitude: 28.0473,
  runnerLatitude: -26.2041,
  runnerLongitude: 28.0473,
  accuracyMetres: 12,
  capturedAt: now,
  expiresAt: "2026-12-10T08:05:00.000Z",
  now,
  locationConsented: true,
};

test("handover geofence accepts a fresh accurate consented GPS fix at the waypoint", () => {
  const result = validateHandoverGeofence(base);
  assert.deepEqual(result, { ok: true, distanceMetres: 0 });
});

test("handover geofence fails closed when active-mission location consent is disabled", () => {
  assert.deepEqual(validateHandoverGeofence({ ...base, locationConsented: false }), {
    ok: false,
    reason: "LOCATION_NOT_CONSENTED",
  });
});

test("handover geofence rejects expired and old GPS fixes", () => {
  assert.deepEqual(validateHandoverGeofence({
    ...base,
    expiresAt: now,
  }), { ok: false, reason: "LOCATION_STALE" });
  assert.deepEqual(validateHandoverGeofence({
    ...base,
    capturedAt: "2026-12-10T07:57:59.999Z",
  }), { ok: false, reason: "LOCATION_STALE" });
});

test("handover geofence rejects future timestamps and inaccurate fixes", () => {
  assert.deepEqual(validateHandoverGeofence({
    ...base,
    capturedAt: "2026-12-10T08:00:30.001Z",
  }), { ok: false, reason: "LOCATION_STALE" });
  assert.deepEqual(validateHandoverGeofence({
    ...base,
    accuracyMetres: HANDOVER_GEOFENCE_MAX_ACCURACY_METRES + 0.1,
  }), { ok: false, reason: "LOCATION_INACCURATE" });
});

test("handover geofence includes the GPS accuracy radius in its distance bound", () => {
  const result = validateHandoverGeofence({
    ...base,
    runnerLongitude: base.targetLongitude + 0.0017,
    accuracyMetres: 50,
  });
  assert.deepEqual(result, { ok: false, reason: "OUTSIDE_HANDOVER_RADIUS" });
});

test("handover geofence rejects malformed coordinates", () => {
  assert.deepEqual(validateHandoverGeofence({
    ...base,
    runnerLatitude: 91,
  }), { ok: false, reason: "INVALID_COORDINATES" });
});

test("handover geofence uses the documented 200 metre default radius", () => {
  assert.equal(HANDOVER_GEOFENCE_RADIUS_METRES, 200);
});
