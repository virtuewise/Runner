import test from "node:test";
import assert from "node:assert/strict";
import { createNetworkOperationsHandlers } from "../src/api/network-operations-handlers.ts";

function handlersFor(principal) {
  return createNetworkOperationsHandlers({
    authenticate: async () => principal,
    executionRepository: {},
    availabilityRepository: {},
    incidentRepository: {},
    incidentTimeline: async () => [],
    queries: { getDispatcherQueue: async ({ limit }) => [{ missionId: "m1", limit }] },
    now: () => "2026-12-16T00:00:00.000Z",
  });
}

test("global tracking is restricted to dispatch and trust roles and returns a bounded server snapshot", async () => {
  const dispatcher = handlersFor({ actorId: "dispatcher-1", role: "dispatcher" });
  const response = await dispatcher.globalTracking(new Request("https://api.test/v1/operations/global-tracking?limit=25"));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    asOf: "2026-12-16T00:00:00.000Z",
    missions: [{ missionId: "m1", limit: 25 }],
  });
  const requester = handlersFor({ actorId: "requester-1", role: "requester" });
  assert.equal((await requester.globalTracking(new Request("https://api.test/v1/operations/global-tracking"))).status, 403);
});

test("global tracking rejects unsafe page sizes and non-GET requests", async () => {
  const handlers = handlersFor({ actorId: "trust-1", role: "trust_operator" });
  assert.equal((await handlers.globalTracking(new Request("https://api.test/v1/operations/global-tracking?limit=251"))).status, 400);
  assert.equal((await handlers.globalTracking(new Request("https://api.test/v1/operations/global-tracking", { method: "POST" }))).status, 405);
});
