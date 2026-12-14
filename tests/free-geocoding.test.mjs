import test from "node:test";
import assert from "node:assert/strict";
import { searchOpenStreetMapPlace, straightLineDistanceKm } from "../src/mobile/free-geocoding.ts";

test("searchOpenStreetMapPlace normalizes valid Nominatim results and ignores out-of-bounds items", async () => {
  const results = await searchOpenStreetMapPlace("Sandton City", {
    fetchImpl: async () => new Response(JSON.stringify([
      {
        display_name: "Sandton City, Maude Street, Sandton, Johannesburg, South Africa",
        lat: "-26.107566",
        lon: "28.056702",
        address: {
          house_number: "83",
          road: "Rivonia Road",
          suburb: "Sandton",
          city: "Johannesburg",
          country_code: "za",
        },
      },
      {
        display_name: "Broken Point",
        lat: "999",
        lon: "28.0",
      },
    ]), { status: 200, headers: { "content-type": "application/json" } }),
  });

  assert.equal(results.length, 1);
  assert.equal(results[0].countryCode, "ZA");
  assert.equal(results[0].locality, "Johannesburg");
  assert.equal(results[0].addressLine, "83 Rivonia Road");
  assert.ok(Math.abs(results[0].latitude + 26.107566) < 1e-6);
});

test("searchOpenStreetMapPlace rejects short queries and computes Haversine straight-line distance", async () => {
  await assert.rejects(() => searchOpenStreetMapPlace("ab"), /between 3 and 160/);
  const distanceKm = straightLineDistanceKm(
    { latitude: -26.2041, longitude: 28.0473 },
    { latitude: -25.7479, longitude: 28.2293 },
  );
  assert.ok(distanceKm > 50 && distanceKm < 60);
});
