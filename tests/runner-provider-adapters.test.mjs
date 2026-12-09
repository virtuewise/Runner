import test from "node:test";
import assert from "node:assert/strict";
import {
  createManifestScreeningAdapter,
  createOsrmDistanceEstimator,
  createSupabaseRealtimeOutboxPublisher,
} from "../src/server/runner-provider-adapters.ts";

const terms = {
  category: "parcel",
  description: "A sealed document envelope",
  currency: "ZAR",
  declaredValueMinor: 1000,
  weightGrams: 250,
  pickup: { countryCode: "ZA", locality: "Johannesburg", addressLine: "1 Main Road", latitude: -26.2041, longitude: 28.0473 },
  destination: { countryCode: "ZA", locality: "Sandton", addressLine: "2 Rivonia Road", latitude: -26.1076, longitude: 28.0567 },
  requiredCapabilities: [],
  prohibitedItemScreeningPassed: false,
};

test("OSRM adapter requests a road route and returns provider distance in metres", async () => {
  let requestedUrl;
  const estimate = createOsrmDistanceEstimator({
    baseUrl: "https://routing.example",
    fetchImpl: async input => {
      requestedUrl = String(input);
      return new Response(JSON.stringify({ code: "Ok", routes: [{ distance: 1234.2 }] }), {
        status: 200, headers: { "content-type": "application/json" },
      });
    },
  });
  assert.equal(await estimate(terms), 1235);
  assert.match(requestedUrl, /route\/v1\/driving\/28\.0473,-26\.2041;28\.0567,-26\.1076/);
  await assert.rejects(() => estimate({ ...terms, pickup: { ...terms.pickup, latitude: undefined } }), /ROUTING_COORDINATES_REQUIRED/);
});

test("manifest screening passes only an explicit provider approval", async () => {
  let request;
  const screen = createManifestScreeningAdapter({
    url: "https://screening.example/check",
    bearerToken: "server-only-test-token",
    fetchImpl: async (input, init) => {
      request = { url: String(input), init };
      return new Response(JSON.stringify({ approved: true }), {
        status: 200, headers: { "content-type": "application/json" },
      });
    },
  });
  assert.equal(await screen(terms), true);
  assert.equal(request.init.headers.authorization, "Bearer server-only-test-token");
  assert.equal(JSON.parse(request.init.body).description, terms.description);

  const deny = createManifestScreeningAdapter({
    url: "https://screening.example/check",
    bearerToken: "server-only-test-token",
    fetchImpl: async () => new Response(JSON.stringify({ approved: false }), { status: 200 }),
  });
  assert.equal(await deny(terms), false);
});

test("Realtime outbox publisher emits private aggregate-scoped events with durable message IDs", async () => {
  let call;
  const publish = createSupabaseRealtimeOutboxPublisher({
    query: async (sql, values) => {
      call = { sql, values };
      return { rowCount: 1 };
    },
  });
  await publish.publish({
    id: "event-123",
    aggregateId: "mission-456",
    eventType: "mission.created",
    payload: { missionId: "mission-456" },
    attempts: 1,
    leaseToken: "lease-token",
  });
  assert.match(call.sql, /runner_internal\.publish_realtime\(\$1::jsonb, \$2::text, \$3::text\)/);
  assert.equal(call.values[1], "mission.created");
  assert.equal(call.values[2], "runner:aggregate:mission-456");
  assert.equal(call.values[0].messageId, "event-123");
  assert.doesNotMatch(call.sql, /realtime\\.send/);
});

test("Realtime outbox publisher propagates verified persistence failures for retry", async () => {
  const publish = createSupabaseRealtimeOutboxPublisher({
    query: async () => { throw new Error("REALTIME_PERSISTENCE_FAILED"); },
  });
  await assert.rejects(() => publish.publish({
    id: "event-124",
    aggregateId: "mission-456",
    eventType: "mission.updated",
    payload: { missionId: "mission-456" },
    attempts: 2,
    leaseToken: "lease-token",
  }), /REALTIME_PERSISTENCE_FAILED/);
});
