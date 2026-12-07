import test from "node:test";
import assert from "node:assert/strict";
import { projectDispatcherMapMarkers } from "../src/domain/mission/dispatcher-geography.ts";

const now = Date.parse("2026-12-07T12:00:00.000Z");
const base = {
  missionId: "mission-1",
  legId: "leg-1",
  pickup: { locality: "Johannesburg", latitude: -26.2041, longitude: 28.0473 },
  destination: { label: "Sandton", latitude: -26.1076, longitude: 28.0567 },
  runnerLocationStatus: "fresh",
  runnerLocation: {
    latitude: -26.2, longitude: 28.05, accuracyMetres: 12,
    capturedAt: "2026-12-07T11:59:30.000Z",
    expiresAt: "2026-12-07T12:04:30.000Z",
  },
};

test("dispatcher geography projects only explicit pickup, destination and fresh Runner coordinates", () => {
  const markers = projectDispatcherMapMarkers(base, now);
  assert.deepEqual(markers.map(marker => marker.kind), ["pickup", "destination", "runner"]);
  assert.equal(markers[0].label, "Johannesburg");
  assert.equal(markers[1].label, "Sandton");
  assert.equal(markers[2].accuracyMetres, 12);
  assert.equal(markers[2].capturedAt, base.runnerLocation.capturedAt);
});

test("addresses without coordinates are not geocoded or assigned invented map points", () => {
  const markers = projectDispatcherMapMarkers({
    ...base,
    pickup: { locality: "Johannesburg", addressLine: "1 Example Road" },
    destination: { locality: "Sandton" },
  }, now);
  assert.deepEqual(markers.map(marker => marker.kind), ["runner"]);
});

test("invalid mission coordinates fail closed independently", () => {
  const markers = projectDispatcherMapMarkers({
    ...base,
    pickup: { latitude: 91, longitude: 28 },
    destination: { latitude: -26, longitude: 181 },
  }, now);
  assert.deepEqual(markers.map(marker => marker.kind), ["runner"]);
});

test("Runner marker is omitted when consent is absent or location is not fresh", () => {
  for (const status of ["stale", "not_shared", "unavailable"]) {
    const markers = projectDispatcherMapMarkers({ ...base, runnerLocationStatus: status }, now);
    assert.deepEqual(markers.map(marker => marker.kind), ["pickup", "destination"]);
  }
});

test("Runner marker rejects invalid accuracy, future fixes, expired fixes and impossible lifetimes", () => {
  const invalid = [
    { ...base.runnerLocation, accuracyMetres: 0 },
    { ...base.runnerLocation, accuracyMetres: 101 },
    { ...base.runnerLocation, capturedAt: "2026-12-07T12:00:01.000Z" },
    { ...base.runnerLocation, expiresAt: "2026-12-07T11:59:00.000Z" },
    { ...base.runnerLocation, expiresAt: "2026-12-07T11:59:30.000Z" },
  ];
  for (const runnerLocation of invalid) {
    const markers = projectDispatcherMapMarkers({ ...base, runnerLocation }, now);
    assert.deepEqual(markers.map(marker => marker.kind), ["pickup", "destination"]);
  }
});

test("invalid clock input returns no map markers", () => {
  assert.deepEqual(projectDispatcherMapMarkers(base, Number.NaN), []);
});
