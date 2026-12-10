import test from "node:test";
import assert from "node:assert/strict";
import { dispatcherOpenStreetMapUrl, formatDispatcherLocation, formatDispatcherLocationFreshness } from "../src/domain/mission/dispatcher-location-presentation.ts";

const now = Date.parse("2026-12-07T12:00:30.000Z");
const location = {
  latitude: -26.2041,
  longitude: 28.0473,
  accuracyMetres: 18.4,
  capturedAt: "2026-12-07T12:00:18.000Z",
  expiresAt: "2026-12-07T12:01:18.000Z",
};

test("formats a fresh consented fix with coordinates, accuracy and age", () => {
  assert.equal(formatDispatcherLocation({ runnerLocationStatus: "fresh", runnerLocation: location }, now),
    "CONSENTED FIX · -26.20410, 28.04730 · ±18m · 12s ago");
});

test("never exposes coordinates for stale, unshared or unavailable locations", () => {
  for (const runnerLocationStatus of ["stale", "not_shared", "unavailable"]) {
    assert.equal(formatDispatcherLocation({ runnerLocationStatus, runnerLocation: location }, now), null);
  }
});

test("fails closed for missing or invalid coordinate and timestamp data", () => {
  assert.equal(formatDispatcherLocation({ runnerLocationStatus: "fresh", runnerLocation: null }, now), null);
  assert.equal(formatDispatcherLocation({ runnerLocationStatus: "fresh", runnerLocation: { ...location, latitude: 91 } }, now), null);
  assert.equal(formatDispatcherLocation({ runnerLocationStatus: "fresh", runnerLocation: { ...location, longitude: Number.NaN } }, now), null);
  assert.equal(formatDispatcherLocation({ runnerLocationStatus: "fresh", runnerLocation: { ...location, capturedAt: "invalid" } }, now), null);
  assert.equal(formatDispatcherLocation({ runnerLocationStatus: "fresh", runnerLocation: location }, Number.NaN), null);
  assert.equal(formatDispatcherLocation({ runnerLocationStatus: "fresh", runnerLocation: { ...location, expiresAt: "2026-12-07T12:00:30.000Z" } }, now), null);
});

test("rejects future capture timestamps and impossible snapshot lifetimes", () => {
  assert.equal(formatDispatcherLocation({ runnerLocationStatus: "fresh", runnerLocation: { ...location, capturedAt: "2026-12-07T12:01:00.000Z" } }, now), null);
  assert.equal(formatDispatcherLocation({ runnerLocationStatus: "fresh", runnerLocation: { ...location, expiresAt: "2026-12-07T12:00:17.000Z" } }, now), null);
  assert.match(formatDispatcherLocation({ runnerLocationStatus: "fresh", runnerLocation: { ...location, capturedAt: "2026-12-07T11:58:00.000Z" } }, now), /2m ago$/);
});


test("creates an OpenStreetMap deep link only for a fresh validated consented fix", async () => {
  assert.equal(dispatcherOpenStreetMapUrl({ runnerLocationStatus: "fresh", runnerLocation: location }, now),
    "https://www.openstreetmap.org/?mlat=-26.204100&mlon=28.047300#map=17/-26.204100/28.047300");
  assert.equal(dispatcherOpenStreetMapUrl({ runnerLocationStatus: "fresh", runnerLocation: location }, Date.parse("2026-12-07T12:01:18.000Z")), null);
  for (const runnerLocationStatus of ["stale", "not_shared", "unavailable"]) {
    assert.equal(dispatcherOpenStreetMapUrl({ runnerLocationStatus, runnerLocation: location }, now), null);
  }
  assert.equal(dispatcherOpenStreetMapUrl({ runnerLocationStatus: "fresh", runnerLocation: { ...location, latitude: 91 } }, now), null);
});


test("formats dispatcher freshness without coordinates and fails closed on invalid telemetry", () => {
  const item = { runnerLocationStatus: "fresh", runnerLocation: location };
  assert.equal(formatDispatcherLocationFreshness(item, now), "FIX 12s AGO · ±18m");
  assert.equal(formatDispatcherLocationFreshness({ runnerLocationStatus: "stale", runnerLocation: location }, now),
    "NO FRESH CONSENTED FIX");
  assert.equal(formatDispatcherLocationFreshness({ runnerLocationStatus: "fresh", runnerLocation: null }, now),
    "NO FRESH CONSENTED FIX");
  assert.equal(formatDispatcherLocationFreshness({ runnerLocationStatus: "fresh",
    runnerLocation: { ...location, capturedAt: "invalid" } }, now), "FIX TIME UNKNOWN");
  assert.equal(formatDispatcherLocationFreshness({ runnerLocationStatus: "fresh",
    runnerLocation: { ...location, accuracyMetres: Number.NaN } }, now), "FIX TIME UNKNOWN");
  assert.equal(formatDispatcherLocationFreshness(item, Number.NaN), "FIX TIME UNKNOWN");
});
