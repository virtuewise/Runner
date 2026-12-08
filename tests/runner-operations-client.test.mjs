import test from "node:test";
import assert from "node:assert/strict";
import { createRunnerOperationsClient } from "../src/api/runner-operations-client.ts";

function mockSession() {
  const calls = [];
  return {
    calls,
    async get(path) {
      calls.push({ method: "GET", path });
      if (path === "/v1/runner/offers") return { offers: [{ offerId: "offer-1" }] };
      if (path === "/v1/runner/availability") return { windows: [{ id: "window-1" }] };
      if (path === "/v1/runner/location-sharing") return { purpose: "active_mission", enabled: false };
      if (path.startsWith("/v1/operations/dispatch-queue")) return { queue: [{ missionId: "mission-1" }] };
      if (path.startsWith("/v1/operations/dispatch-legs/")) return { recommendations: {
        legId:"leg/one",asOf:"2026-12-08T12:00:00.000Z",rankingBasis:"workload_only",
        distanceDisclaimer:"Straight-line distance only; not road distance or ETA",recommendations:[],
      } };
      if (path.startsWith("/v1/operations/incidents")) return { incidents: [{ incidentId: "incident-1" }] };
      if (path.endsWith("/timeline")) return { events: [{ sequence: 1, actorId: "trust-1", actorRole: "trust_operator", eventType: "incident.reported", payload: {}, occurredAt: "2026-12-07T09:00:00.000Z" }] };
      if (path.startsWith("/v1/operations/outbox/dead-letters")) return { deadLetters: [{ id: "message-1", eventType: "mission.created", attempts: 8 }], metrics: { pending: 2, leased: 1, deadLettered: 1, published: 12, oldestPendingAgeSeconds: 90, averageDeliveryLatencySeconds: 3 } };
      if (path.includes("/tracking")) return { mission: { missionId: "mission/with spaces" } };
      if (path.includes("/events?")) return { events: [{ eventId: "event-2", sequence: 2 }], hasMore: false, nextCursor: 2 };
      throw new Error("Unexpected GET " + path);
    },
    async post(path, body, headers) {
      calls.push({ method: "POST", path, body, ...(headers ? { headers } : {}) });
      const missionTerms = {
        category: "parcel", description: "Sealed document pack", currency: "ZAR",
        declaredValueMinor: 12500, weightGrams: 500, requiredCapabilities: [],
        prohibitedItemScreeningPassed: false,
        pickup: { countryCode: "ZA", locality: "Johannesburg", addressLine: "1 Main Road", latitude: -26.2, longitude: 28.0 },
        destination: { countryCode: "ZA", locality: "Sandton", addressLine: "2 Rivonia Road", latitude: -26.1, longitude: 28.05 },
      };
      if (path === "/v1/missions") return { data: { id: "mission-uuid", requesterId: "requester-1", status: "draft", terms: missionTerms, createdAt: "2026-12-08T12:00:00.000Z", updatedAt: "2026-12-08T12:00:00.000Z", version: 1 } };
      if (path === "/v1/missions/mission-uuid/quote") return { data: { id: "mission-uuid", requesterId: "requester-1", status: "quoted", terms: missionTerms, quote: { requesterTotal: { amountMinor: 2500, currency: "ZAR" } }, createdAt: "2026-12-08T12:00:00.000Z", updatedAt: "2026-12-08T12:01:00.000Z", version: 2 } };
      if (path === "/v1/missions/mission-uuid/publish") return { data: { id: "mission-uuid", requesterId: "requester-1", status: "open", terms: missionTerms, quote: { requesterTotal: { amountMinor: 2500, currency: "ZAR" } }, createdAt: "2026-12-08T12:00:00.000Z", updatedAt: "2026-12-08T12:02:00.000Z", version: 3 } };
      if (path === "/v1/runner/location-sharing")
        return { purpose: "active_mission", enabled: body.enabled };
      if (path === "/v1/runner/location") return { status: "recorded" };
      if (path === "/v1/runner/availability") return { updated: true };
      if (path.endsWith("/offers") && path.startsWith("/v1/operations/dispatch-legs/")) return { offer: {
        id:"offer-1",legId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",missionId:"mission-1",
        runnerId:body.runnerId,status:"offered",expiresAt:"2026-12-08T12:05:00.000Z",
        createdAt:"2026-12-08T12:00:00.000Z",version:1,
      } };

      if (path === "/v1/custody/challenges")
        return { challenge: { id: "challenge-1" }, token: "one-time-token" };
      if (path.includes("/outbox/dead-letters/") && path.endsWith("/replay")) return { replayed: true, alreadyReplayed: false };
      if (path.includes("/transition")) return { incident: { incidentId: "incident-1", status: body.nextStatus, version: body.expectedVersion + 1 }, replayed: false };
      if (path.endsWith("/safety-hold/release")) return { released: true, replayed: false };
      if (path.endsWith("/safety-hold")) return { placed: true, replayed: false };
      if (path.endsWith("/confirm"))
        return { challenge: { id: "challenge-1", status: "pending" } };
      return {};
    },
  };
}

test("Runner operations client uses authenticated API routes and unwraps read models", async () => {
  const session = mockSession();
  const client = createRunnerOperationsClient(session);
  assert.equal((await client.getOffers())[0].offerId, "offer-1");
  assert.equal((await client.getAvailability())[0].id, "window-1");
  assert.equal((await client.getLocationSharing()).enabled, false);
  assert.equal((await client.getDispatcherQueue(25))[0].missionId, "mission-1");
  const candidateRecommendations=await client.getDispatcherCandidateRecommendations("leg/one",12);
  assert.equal(candidateRecommendations.legId,"leg/one");
  assert.ok(session.calls.some(call=>call.path==="/v1/operations/dispatch-legs/leg%2Fone/candidates?limit=12"));
  assert.equal((await client.getIncidentQueue(10))[0].incidentId, "incident-1");
  assert.equal((await client.getIncidentTimeline("incident-1"))[0].eventType, "incident.reported");
  assert.equal((await client.getMissionTracking("mission/with spaces")).missionId, "mission/with spaces");
  const replay = await client.getMissionEvents("mission/with spaces", 1, 25);
  assert.equal(replay.events[0].sequence, 2);
  assert.ok(session.calls.some(call => call.path === "/v1/missions/mission%2Fwith%20spaces/tracking"));
  assert.ok(session.calls.some(call => call.path === "/v1/missions/mission%2Fwith%20spaces/events?after=1&limit=25"));
  assert.ok(session.calls.some(call => call.path === "/v1/operations/dispatch-queue?limit=25"));
  assert.ok(session.calls.some(call => call.path === "/v1/incidents/incident-1/timeline"));
});

test("Runner operations client sends offer decisions and availability without client identity", async () => {
  const session = mockSession();
  const client = createRunnerOperationsClient(session);
  await client.respondToOffer("offer/with spaces", "accept");
  await client.setAvailability({
    availableFrom: "2026-11-27T08:00:00.000Z",
    availableUntil: "2026-11-27T17:00:00.000Z",
    status: "available",
  });
  assert.deepEqual(session.calls[0], {
    method: "POST", path: "/v1/runner/offers/respond",
    body: { offerId: "offer/with spaces", decision: "accept" },
  });
  assert.equal("runnerId" in session.calls[1].body, false);
  assert.equal((await client.setLocationSharing(true)).enabled, true);
});

test("Runner operations client rejects malformed identifiers, windows and limits before network calls", async () => {
  const session = mockSession();
  const client = createRunnerOperationsClient(session);
  await assert.rejects(() => client.respondToOffer("", "accept"), /Invalid offer ID/);
  await assert.rejects(() => client.getMissionTracking(""), /Invalid mission ID/);
  await assert.rejects(() => client.getDispatcherQueue(0), /Limit must be/);
  await assert.rejects(() => client.getDispatcherCandidateRecommendations("leg-1",51), /between 1 and 50/);
  await assert.rejects(() => client.setAvailability({
    availableFrom: "2026-11-27T17:00:00.000Z",
    availableUntil: "2026-11-27T08:00:00.000Z",
    status: "available",
  }), /valid, increasing time window/);
  assert.equal(session.calls.length, 0);
});

test("Runner operations client issues and confirms one-time custody challenges", async () => {
  const session = mockSession();
  const client = createRunnerOperationsClient(session);
  const issued = await client.issueCustodyChallenge({
    missionId: "mission-1",
    legId: "leg-1",
    receivingLegId: "leg-2",
    purpose: "relay_handover",
    ttlSeconds: 300,
  });
  assert.equal(issued.token, "one-time-token");
  assert.equal(session.calls.at(-1).path, "/v1/custody/challenges");
  assert.deepEqual(session.calls.at(-1).body, {
    missionId: "mission-1",
    legId: "leg-1",
    receivingLegId: "leg-2",
    purpose: "relay_handover",
    ttlSeconds: 300,
  });

  await client.confirmCustodyChallenge("challenge-1", "one-time-token");
  assert.equal(session.calls.at(-1).path, "/v1/custody/challenges/challenge-1/confirm");
  assert.deepEqual(session.calls.at(-1).body, { token: "one-time-token" });
});

test("Runner operations client rejects invalid custody challenge shapes before network calls", async () => {
  const session = mockSession();
  const client = createRunnerOperationsClient(session);
  await assert.rejects(() => client.issueCustodyChallenge({
    missionId: "mission-1", legId: "leg-1", purpose: "relay_handover",
  }), /requires a receiving leg/);
  await assert.rejects(() => client.issueCustodyChallenge({
    missionId: "mission-1", legId: "leg-1", receivingLegId: "leg-1", purpose: "relay_handover",
  }), /must differ/);
  await assert.rejects(() => client.confirmCustodyChallenge("challenge-1", ""), /Invalid custody token/);
  assert.equal(session.calls.length, 0);
});

test("Runner operations client submits location without client identity and validates fixes", async () => {
  const session = mockSession();
  const client = createRunnerOperationsClient(session);
  const location = {
    latitude: -26.2041,
    longitude: 28.0473,
    accuracyMetres: 12,
    capturedAt: "2026-11-26T12:00:00.000Z",
    sequence: 7,
  };
  assert.deepEqual(await client.submitLocation(location), { status: "recorded" });
  assert.equal(session.calls[0].path, "/v1/runner/location");
  assert.deepEqual(session.calls[0].body, location);
  assert.equal("runnerId" in session.calls[0].body, false);

  await assert.rejects(() => client.submitLocation({ ...location, latitude: 120 }), /Invalid Runner location snapshot/);
  assert.equal(session.calls.length, 1);
});


test("Runner operations client reads outbox metadata and replays with reason and idempotency key", async () => {
  const session = mockSession();
  const client = createRunnerOperationsClient(session);
  const result = await client.getOutboxOperations(20);
  assert.equal(result.deadLetters[0].id, "message-1");
  assert.equal(result.metrics.deadLettered, 1);
  assert.ok(session.calls.some(call => call.path === "/v1/operations/outbox/dead-letters?limit=20"));

  const replay = await client.replayOutboxDeadLetter("message-1", {
    reason: "Provider recovered; retrying delivery", idempotencyKey: "replay-attempt-001",
  });
  assert.deepEqual(replay, { replayed: true, alreadyReplayed: false });
  assert.deepEqual(session.calls.at(-1), {
    method: "POST",
    path: "/v1/operations/outbox/dead-letters/message-1/replay",
    body: { reason: "Provider recovered; retrying delivery", idempotencyKey: "replay-attempt-001" },
  });
});

test("dispatcher offer client sends the selected Runner with a bounded idempotency key",async()=>{
  const session=mockSession();
  const client=createRunnerOperationsClient(session);
  const offer=await client.createDispatcherOffer(
    "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    "dispatch-offer-client-0001",
  );
  assert.equal(offer.runnerId,"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
  assert.deepEqual(session.calls.at(-1),{
    method:"POST",
    path:"/v1/operations/dispatch-legs/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/offers",
    body:{runnerId:"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",idempotencyKey:"dispatch-offer-client-0001"},
  });
});
test("dispatcher offer client rejects unsafe command input before network calls",async()=>{
  const session=mockSession();
  const client=createRunnerOperationsClient(session);
  await assert.rejects(()=>client.createDispatcherOffer("leg","runner","short"),/idempotency key/);
  assert.equal(session.calls.length,0);
});
test("Runner operations client rejects unsafe outbox replay input before network calls", async () => {
  const session = mockSession();
  const client = createRunnerOperationsClient(session);
  await assert.rejects(() => client.getOutboxOperations(0), /Limit must be/);
  await assert.rejects(() => client.replayOutboxDeadLetter("message-1", { reason: "x", idempotencyKey: "key" }), /Replay reason/);
  await assert.rejects(() => client.replayOutboxDeadLetter("message-1", { reason: "valid reason", idempotencyKey: "" }), /idempotency key/);
  assert.equal(session.calls.length, 0);
});


test("Runner operations client transitions incidents with optimistic version and idempotency", async () => {
  const session = mockSession();
  const client = createRunnerOperationsClient(session);
  const result = await client.transitionIncident("incident/one", {
    expectedVersion: 4,
    nextStatus: "investigating",
    idempotencyKey: "incident-transition-0001",
  });
  assert.equal(result.incident.status, "investigating");
  assert.equal(result.replayed, false);
  assert.deepEqual(session.calls.at(-1), {
    method: "POST",
    path: "/v1/incidents/incident%2Fone/transition",
    body: {
      expectedVersion: 4,
      nextStatus: "investigating",
      idempotencyKey: "incident-transition-0001",
    },
  });
});

test("Runner operations client requires resolution evidence for terminal incident transitions", async () => {
  const session = mockSession();
  const client = createRunnerOperationsClient(session);
  await assert.rejects(() => client.transitionIncident("incident-1", {
    expectedVersion: 2,
    nextStatus: "resolved",
    idempotencyKey: "incident-transition-0002",
  }), /Resolution code and note are required/);
  await assert.rejects(() => client.transitionIncident("incident-1", {
    expectedVersion: 0,
    nextStatus: "triaged",
    idempotencyKey: "incident-transition-0003",
  }), /Invalid incident version/);
  await assert.rejects(() => client.transitionIncident("incident-1", {
    expectedVersion: 2,
    nextStatus: "resolved",
    idempotencyKey: "bad key",
    resolutionCode: "verified",
    resolutionNote: "Evidence reviewed and issue resolved",
  }), /Invalid incident idempotency key/);
  assert.equal(session.calls.length, 0);
});


test("Runner operations client places a mission safety hold with reason and idempotency", async () => {
  const session = mockSession();
  const client = createRunnerOperationsClient(session);
  const result = await client.placeMissionSafetyHold("mission-1", { reason: "Safety review required before movement", idempotencyKey: "safety-hold-mission-0001" });
  assert.deepEqual(result, { placed: true, replayed: false });
  assert.deepEqual(session.calls.at(-1), { method: "POST", path: "/v1/missions/mission-1/safety-hold", body: { reason: "Safety review required before movement", idempotencyKey: "safety-hold-mission-0001" } });
});

test("Runner operations client rejects unsafe mission safety hold input before network calls", async () => {
  const session = mockSession();
  const client = createRunnerOperationsClient(session);
  await assert.rejects(() => client.placeMissionSafetyHold("mission-1", { reason: "x", idempotencyKey: "safety-hold-mission-0001" }), /Safety hold reason/);
  await assert.rejects(() => client.placeMissionSafetyHold("mission-1", { reason: "Valid reason", idempotencyKey: "short" }), /idempotency key/);
  await assert.rejects(() => client.placeMissionSafetyHold("", { reason: "Valid reason", idempotencyKey: "safety-hold-mission-0001" }), /Invalid mission ID/);
  assert.equal(session.calls.length, 0);
});

test("Runner operations client validates and submits versioned safety-hold release evidence",async()=>{
 const session=mockSession();const client=createRunnerOperationsClient(session);
 const result=await client.releaseMissionSafetyHold("mission-1",{
  expectedVersion:7,justification:"Independent safety review completed and route verified.",
  idempotencyKey:"safety-release-client-001",
 });
 assert.deepEqual(result,{released:true,replayed:false});
 assert.deepEqual(session.calls[0],{
  method:"POST",path:"/v1/missions/mission-1/safety-hold/release",
  body:{expectedVersion:7,justification:"Independent safety review completed and route verified.",idempotencyKey:"safety-release-client-001"},
 });
 await assert.rejects(()=>client.releaseMissionSafetyHold("mission-1",{
  expectedVersion:0,justification:"Independent safety review completed.",idempotencyKey:"safety-release-client-002",
 }),/Invalid mission version/);
 await assert.rejects(()=>client.releaseMissionSafetyHold("mission-1",{
  expectedVersion:7,justification:"short",idempotencyKey:"safety-release-client-003",
 }),/Release justification/);
 assert.equal(session.calls.length,1);
});


test("Runner operations client rejects invalid mission replay cursors and page sizes before network calls", async () => {
  const session = mockSession();
  const client = createRunnerOperationsClient(session);
  await assert.rejects(() => client.getMissionEvents("mission-1", -1), /non-negative safe integer/);
  await assert.rejects(() => client.getMissionEvents("mission-1", Number.MAX_SAFE_INTEGER + 1), /non-negative safe integer/);
  await assert.rejects(() => client.getMissionEvents("mission-1", 0, 101), /between 1 and 100/);
  await assert.rejects(() => client.getMissionEvents("", 0, 10), /Invalid mission ID/);
  assert.equal(session.calls.length, 0);
});


test("Runner operations client opens mission SSE with a validated replay cursor", async () => {
  const calls = [];
  const session = {
    async get() { throw new Error("unexpected replay request"); },
    async post() { throw new Error("unexpected mutation"); },
    async openEventStream(path, signal, lastEventId) {
      calls.push({ path, signal, lastEventId });
      return { status: 200, headers: { "content-type": "text/event-stream" }, chunks: (async function* () {})() };
    },
  };
  const client = createRunnerOperationsClient(session);
  const controller = new AbortController();
  const response = await client.openMissionEventStream("mission/one", controller.signal, 17);
  assert.equal(response.status, 200);
  assert.deepEqual(calls[0], {
    path: "/v1/missions/mission%2Fone/events/stream?after=17",
    signal: controller.signal,
    lastEventId: "17",
  });
  await assert.rejects(
    () => client.openMissionEventStream("mission-1", controller.signal, -1),
    /non-negative safe integer/,
  );
  assert.equal(calls.length, 1);
});

test("Runner operations client fails closed when session has no stream capability", async () => {
  const session = { async get() {}, async post() {} };
  const client = createRunnerOperationsClient(session);
  await assert.rejects(
    () => client.openMissionEventStream("mission-1", new AbortController().signal),
    /does not support event streaming/,
  );
});

test("Runner operations client fails closed on malformed location and availability acknowledgements", async () => {
  const locationSession = {
    async get() { return {}; },
    async post(path) {
      if (path === "/v1/runner/location") return { status: "accepted-ish" };
      return { updated: false };
    },
  };
  const client = createRunnerOperationsClient(locationSession);
  const location = {
    latitude: -26.2041,
    longitude: 28.0473,
    accuracyMetres: 12,
    capturedAt: "2026-11-26T12:00:00.000Z",
    sequence: 8,
  };
  await assert.rejects(() => client.submitLocation(location), /Invalid Runner location-submission response/);
  await assert.rejects(() => client.setAvailability({
    availableFrom: "2026-11-27T08:00:00.000Z",
    availableUntil: "2026-11-27T17:00:00.000Z",
    status: "available",
  }), /Invalid Runner availability acknowledgement/);
});

test("Runner location-sharing responses must be valid and confirm the requested state", async () => {
  const malformed = createRunnerOperationsClient({
    async get() { return { purpose: "all_the_time", enabled: true }; },
    async post() { return { purpose: "active_mission", enabled: false }; },
  });
  await assert.rejects(() => malformed.getLocationSharing(), /Invalid Runner location-sharing response/);
  await assert.rejects(() => malformed.setLocationSharing(true), /did not match the requested state/);
  const valid = createRunnerOperationsClient({
    async get() { return { purpose: "active_mission", enabled: true }; },
    async post() { return { purpose: "active_mission", enabled: true }; },
  });
  assert.deepEqual(await valid.getLocationSharing(), { purpose: "active_mission", enabled: true });
  assert.deepEqual(await valid.setLocationSharing(true), { purpose: "active_mission", enabled: true });
});

test("requester client creates, quotes and publishes a mission with server-owned idempotency and version headers", async () => {
  const session = mockSession();
  const client = createRunnerOperationsClient(session);
  const terms = {
    category: "parcel", description: "Sealed document pack", currency: "ZAR",
    declaredValueMinor: 12500, weightGrams: 500, requiredCapabilities: [],
    prohibitedItemScreeningPassed: false,
    pickup: { countryCode: "ZA", locality: "Johannesburg", addressLine: "1 Main Road", latitude: -26.2, longitude: 28.0 },
    destination: { countryCode: "ZA", locality: "Sandton", addressLine: "2 Rivonia Road", latitude: -26.1, longitude: 28.05 },
  };
  const created = await client.createMission(terms, "create-mission-key-0001");
  assert.equal(created.status, "draft");
  assert.equal(session.calls.at(-1).path, "/v1/missions");
  assert.equal(session.calls.at(-1).headers["Idempotency-Key"], "create-mission-key-0001");

  const quoted = await client.quoteMission(created.id, created.version, "quote-mission-key-0001");
  assert.equal(quoted.status, "quoted");
  assert.equal(session.calls.at(-1).path, "/v1/missions/mission-uuid/quote");
  assert.equal(session.calls.at(-1).headers["If-Match"], '"1"');
  assert.equal(session.calls.at(-1).headers["Idempotency-Key"], "quote-mission-key-0001");

  const published = await client.publishMission(quoted.id, quoted.version, "publish-mission-key-0001");
  assert.equal(published.status, "open");
  assert.equal(session.calls.at(-1).path, "/v1/missions/mission-uuid/publish");
  assert.equal(session.calls.at(-1).headers["If-Match"], '"2"');
  assert.equal(session.calls.at(-1).headers["Idempotency-Key"], "publish-mission-key-0001");
});

test("requester client rejects missing map coordinates and invalid mission command headers", async () => {
  const session = mockSession();
  const client = createRunnerOperationsClient(session);
  const terms = {
    category: "parcel", description: "Sealed document pack", currency: "ZAR",
    declaredValueMinor: 12500, weightGrams: 500, requiredCapabilities: [],
    prohibitedItemScreeningPassed: false,
    pickup: { countryCode: "ZA", locality: "Johannesburg", addressLine: "1 Main Road" },
    destination: { countryCode: "ZA", locality: "Sandton", addressLine: "2 Rivonia Road", latitude: -26.1, longitude: 28.05 },
  };
  await assert.rejects(() => client.createMission(terms, "create-mission-key-0001"), /map coordinates/);
  await assert.rejects(() => client.createMission({ ...terms, pickup: { ...terms.pickup, latitude: -26.2, longitude: 28.0 } }, "short"), /idempotency key/);
  await assert.rejects(() => client.quoteMission("mission-uuid", 0, "quote-mission-key-0001"), /mission version/);
  assert.equal(session.calls.length, 0);
});
