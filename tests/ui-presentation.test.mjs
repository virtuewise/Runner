import test from "node:test";
import assert from "node:assert/strict";
import {
  buildRouteGeoJson,
  coordinateOf,
  formatCountdownRemaining,
  placeLabel,
  statusTone,
} from "../src/ui/format/presentation.ts";

test("presentation helpers format places, coordinates, route GeoJSON, status tones, and countdowns", () => {
  assert.equal(
    placeLabel({ addressLine: "83 Rivonia Rd", locality: "Sandton", countryCode: "za" }),
    "83 Rivonia Rd, Sandton",
  );
  assert.equal(placeLabel({}), "Location details restricted");

  assert.deepEqual(coordinateOf({ latitude: "-26.1", longitude: 28.05 }), { latitude: -26.1, longitude: 28.05 });
  assert.equal(coordinateOf({ latitude: 95, longitude: 28 }), null);

  assert.equal(statusTone("safety_hold"), "danger");
  assert.equal(statusTone("degraded"), "warning");
  assert.equal(statusTone("delivered"), "live");
  assert.equal(statusTone("open"), "info");
  assert.equal(statusTone("draft"), "neutral");

  const route = buildRouteGeoJson([
    { latitude: -26.2, longitude: 28.0 },
    { latitude: -26.1, longitude: 28.1 },
  ]);
  assert.equal(route?.features[0].geometry.type, "LineString");
  assert.deepEqual(route?.features[0].geometry.coordinates, [[28.0, -26.2], [28.1, -26.1]]);
  assert.equal(buildRouteGeoJson([{ latitude: -26.2, longitude: 28.0 }]), null);

  const now = Date.UTC(2026, 11, 14, 12, 0, 0);
  assert.equal(formatCountdownRemaining("2026-12-14T12:04:30.000Z", now), "04:30");
  assert.equal(formatCountdownRemaining("2026-12-14T11:59:00.000Z", now), "Expired");
});
