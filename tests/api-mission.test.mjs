import test from "node:test";
import assert from "node:assert/strict";
import { createMissionApi } from "../src/api/mission-api.ts";

const requester = { actorId: "11111111-1111-4111-8111-111111111111", role: "requester" };
const validTerms = {
  category: "parcel",
  description: "Small sealed parcel",
  currency: "ZAR",
  declaredValueMinor: 25000,
  weightGrams: 850,
  pickup: { countryCode: "ZA", locality: "Johannesburg", addressLine: "1 Main Road" },
  destination: { countryCode: "ZA", locality: "Sandton", addressLine: "2 Market Street" },
  requiredCapabilities: [],
};
function fixture(options = {}) {
  const missions = new Map();
  const legs = [];
  const receipts = new Map();
  const events = [];
  let inTransaction = false;
  let screenCalls = 0;
  let distanceCalls = 0;
  const tx = {
    async insertMission(mission) { missions.set(mission.id, mission); },
    async listMissionsByRequester(requesterId, limit) {
      return Array.from(missions.values())
        .filter(mission => mission.requesterId === requesterId)
        .slice(0, limit);
    },
    async loadMission(id) { return missions.get(id) ?? null; },
    async loadMissionForUpdate(id) { return missions.get(id) ?? null; },
    async loadRunnerEligibility() { return null; },
    async saveMission(mission, expected) {
      const current = missions.get(mission.id);
      if (!current || current.version !== expected) return false;
      missions.set(mission.id, mission);
      return true;
    },
    async ensureInitialLeg(input) {
      legs.push(input);
    },
    async appendEvents(items) { events.push(...items); },
    async claimIdempotency(input) {
      const key = [input.actorId, input.scope, input.key].join(":");
      const existing = receipts.get(key);
      if (existing) return existing.hash === input.requestHash
        ? (existing.body ? { kind: "replay", responseStatus: existing.status, responseBody: existing.body } : { kind: "conflict" })
        : { kind: "conflict" };
      receipts.set(key, { hash: input.requestHash, body: null, status: null });
      return { kind: "claimed" };
    },
    async completeIdempotency(input) {
      const key = [input.actorId, input.scope, input.key].join(":");
      const receipt = receipts.get(key);
      receipt.status = input.responseStatus;
      receipt.body = input.responseBody;
    },
  };
  const repository = {
    async findIdempotency(input) {
      const key = [input.actorId, input.scope, input.key].join(":");
      const existing = receipts.get(key);
      if (!existing) return null;
      if (existing.hash !== input.requestHash) return { kind: "conflict" };
      return existing.body
        ? { kind: "replay", responseStatus: existing.status, responseBody: existing.body }
        : { kind: "conflict" };
    },
    unitOfWork: {
      async run(work) {
        const outer = inTransaction;
        inTransaction = true;
        try {
          return await work(tx);
        } finally {
          inTransaction = outer;
        }
      },
    },
  };
  let id = 0;
  const api = createMissionApi({
    repository,
    authenticate: options.authenticate ?? (async () => requester),
    pricingPolicy: () => ({
      version: "test-v1", currency: "ZAR", baseMinor: 2500, perKilometreMinor: 100,
      handlingMinor: 500, platformFeeBasisPoints: 1000, runnerShareBasisPoints: 7000,
      quoteValidityMinutes: 15,
    }),
    estimateDistanceMetres: async () => {
      distanceCalls += 1;
      if (options.onEstimateDistance) options.onEstimateDistance({ inTransaction });
      return 12000;
    },
    screenManifest: async () => {
      screenCalls += 1;
      return true;
    },
    pricingServiceActorId: "22222222-2222-4222-8222-222222222222",
    now: () => "2026-11-26T00:00:00.000Z",
    newId: () => `33333333-3333-4333-8333-${String(++id).padStart(12, "0")}`,
  });
  return {
    api,
    missions,
    legs,
    events,
    get screenCalls() { return screenCalls; },
    get distanceCalls() { return distanceCalls; },
  };
}
function post(url, body, key = "mission-create-key-0001", extra = {}) {
  return new Request(`https://runner.test${url}`, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": key, ...extra },
    body: JSON.stringify(body),
  });
}

test("mission API rejects unauthenticated requests", async () => {
  const { api } = fixture();
  const unauthenticated = createMissionApi({
    repository: { unitOfWork: { run: async () => { throw new Error("must not run"); } } },
    authenticate: async () => null,
    pricingPolicy: () => { throw new Error("unused"); },
    estimateDistanceMetres: async () => 0,
    screenManifest: async () => true,
    pricingServiceActorId: "22222222-2222-4222-8222-222222222222",
  });
  const response = await unauthenticated(new Request("https://runner.test/v1/missions", { method: "POST" }));
  assert.equal(response.status, 401);
});

test("mission API creates a draft using server-derived requester identity", async () => {
  const { api, missions, events } = fixture();
  const response = await api(post("/v1/missions", { terms: validTerms }));
  const body = await response.json();
  assert.equal(response.status, 201);
  assert.equal(body.data.requesterId, requester.actorId);
  assert.equal(body.data.status, "draft");
  assert.equal(missions.size, 1);
  assert.equal(events.length, 1);
  assert.equal(response.headers.get("etag"), '"1"');
});

test("mission API rejects more than twenty required capabilities", async () => {
  const { api, missions } = fixture();
  const terms = {
    ...validTerms,
    requiredCapabilities: Array.from({ length: 21 }, (_, index) => `capability-${index}`),
  };
  const response = await api(post("/v1/missions", { terms }));
  assert.equal(response.status, 400);
  assert.equal(missions.size, 0);
});

test("mission API replays an identical idempotent create request", async () => {
  const { api, missions, events } = fixture();
  const payload = { terms: validTerms };
  const first = await api(post("/v1/missions", payload));
  const second = await api(post("/v1/missions", payload));
  assert.equal(first.status, 201);
  assert.equal(second.status, 201);
  assert.deepEqual(await second.json(), await first.json());
  assert.equal(missions.size, 1);
  assert.equal(events.length, 1);
});

test("mission API refuses manifests rejected by server-side screening", async () => {
  const repository = { unitOfWork: { run: async () => { throw new Error("screening must stop before persistence"); } } };
  const api = createMissionApi({
    repository,
    authenticate: async () => requester,
    pricingPolicy: () => { throw new Error("unused"); },
    estimateDistanceMetres: async () => 0,
    screenManifest: async () => false,
    pricingServiceActorId: "22222222-2222-4222-8222-222222222222",
  });
  const response = await api(post("/v1/missions", { terms: validTerms }));
  assert.equal(response.status, 422);
});

test("mission API prices and publishes with optimistic version checks and creates an initial dispatch leg", async () => {
  let estimateInsideTx = null;
  const store = fixture({
    onEstimateDistance: ({ inTransaction }) => { estimateInsideTx = inTransaction; },
  });
  const { api, legs } = store;
  const created = await api(post("/v1/missions", { terms: validTerms }));
  const createdBody = await created.json();
  const missionId = createdBody.data.id;
  const quoteRequest = post(`/v1/missions/${missionId}/quote`, {}, "mission-quote-key-0001", { "if-match": '"1"' });
  assert.equal(quoteRequest.headers.get("if-match"), '"1"');
  const quote = await api(quoteRequest);
  const quoteBody = await quote.json();
  assert.equal(quote.status, 200);
  assert.equal(quoteBody.data.status, "quoted");
  assert.equal(quoteBody.data.quote.requesterTotal.currency, "ZAR");
  assert.equal(estimateInsideTx, false);
  const published = await api(post(`/v1/missions/${missionId}/publish`, {}, "mission-publish-key-01", { "if-match": '"2"' }));
  const publishedBody = await published.json();
  assert.equal(published.status, 200);
  assert.equal(publishedBody.data.status, "open");
  assert.equal(publishedBody.data.version, 3);
  assert.equal(legs.length, 1);
  assert.equal(legs[0].mission.id, missionId);
});

test("mission API replays idempotent create without re-running external screening", async () => {
  const store = fixture();
  const payload = { terms: validTerms };
  const first = await store.api(post("/v1/missions", payload, "mission-create-replay-1"));
  const second = await store.api(post("/v1/missions", payload, "mission-create-replay-1"));
  assert.equal(first.status, 201);
  assert.equal(second.status, 201);
  assert.equal(store.screenCalls, 1);
});

test("mission API lists authenticated requester missions and rejects non-requesters", async () => {
  const store = fixture();
  await store.api(post("/v1/missions", { terms: validTerms }, "mission-list-key-0001"));
  const listResponse = await store.api(new Request("https://runner.test/v1/missions?limit=10"));
  assert.equal(listResponse.status, 200);
  const listBody = await listResponse.json();
  assert.equal(listBody.data.length, 1);
  assert.equal(listBody.data[0].requesterId, requester.actorId);

  const runnerStore = fixture({
    authenticate: async () => ({ actorId: "44444444-4444-4444-8444-444444444444", role: "runner" }),
  });
  const forbidden = await runnerStore.api(new Request("https://runner.test/v1/missions"));
  assert.equal(forbidden.status, 403);
});

test("mission API rejects stale mission versions without calling external routing", async () => {
  const store = fixture();
  const created = await store.api(post("/v1/missions", { terms: validTerms }));
  const missionId = (await created.json()).data.id;
  const quote = await store.api(post(`/v1/missions/${missionId}/quote`, {}, "mission-quote-key-0002", { "if-match": '"0"' }));
  assert.equal(quote.status, 409);
  assert.equal(store.distanceCalls, 0);
});
