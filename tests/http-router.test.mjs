import test from "node:test";
import assert from "node:assert/strict";
import { createRunnerApiRouter } from "../src/api/http-router.ts";

const missionId = "11111111-1111-4111-8111-111111111111";
const incidentId = "22222222-2222-4222-8222-222222222222";
const challengeId = "33333333-3333-4333-8333-333333333333";

function response(label) {
  return new Response(JSON.stringify({ handler: label }), {
    status: 200, headers: { "content-type": "application/json" },
  });
}
function handlers() {
  const calls = [];
  const make = label => async (...args) => {
    calls.push({ label, args });
    return response(label);
  };
  return {
    calls,
    deps: {
      missionApi: make("missionApi"),
      operations: {
        runnerLocationSharing: make("runnerLocationSharing"),
        runnerLocation: make("runnerLocation"),
        runnerAvailability: make("runnerAvailability"),
        runnerOffers: make("runnerOffers"),
        runnerAssignments: make("runnerAssignments"),
        respondToOffer: make("respondToOffer"),
        dispatcherQueue: make("dispatcherQueue"),
        dispatcherCandidateRecommendations: make("dispatcherCandidateRecommendations"),
        createDispatcherOffer: make("createDispatcherOffer"),
        incidentQueue: make("incidentQueue"),
        reportIncident: make("reportIncident"),
        transitionIncident: make("transitionIncident"),
        incidentTimeline: make("incidentTimeline"),
        placeSafetyHold: make("placeSafetyHold"),
        releaseSafetyHold: make("releaseSafetyHold"),
        missionTracking: make("missionTracking"),
        missionEvents: make("missionEvents"),
        missionEventStream: make("missionEventStream"),
      },
      outboxOperations: {
        deadLetters: make("outboxDeadLetters"),
        replay: make("outboxReplay"),
      },
      custody: { issue: make("custodyIssue"), confirm: make("custodyConfirm") },
    },
  };
}

test("HTTP router dispatches mission API resources and commands", async () => {
  const h = handlers();
  const router = createRunnerApiRouter(h.deps);
  for (const path of ["/health", "/v1/missions", `/v1/missions/${missionId}`,
    `/v1/missions/${missionId}/quote`, `/v1/missions/${missionId}/publish`]) {
    await router(new Request(`https://api.runner.test${path}`));
  }
  assert.equal(h.calls.length, 5);
  assert.ok(h.calls.every(call => call.label === "missionApi"));
});

test("HTTP router dispatches Runner, dispatch, incident and outbox operations", async () => {
  const h = handlers();
  const router = createRunnerApiRouter(h.deps);
  const paths = [
    ["/v1/runner/location-sharing", "runnerLocationSharing"],
    ["/v1/runner/location", "runnerLocation"],
    ["/v1/runner/availability", "runnerAvailability"],
    ["/v1/runner/assignments", "runnerAssignments"],
    ["/v1/runner/offers", "runnerOffers"],
    ["/v1/runner/offers/respond", "respondToOffer"],
    ["/v1/operations/outbox/dead-letters", "outboxDeadLetters"],
    ["/v1/operations/dispatch-queue", "dispatcherQueue"],
    ["/v1/operations/incidents", "incidentQueue"],
    ["/v1/incidents", "reportIncident"],
  ];
  for (const [path] of paths) await router(new Request(`https://api.runner.test${path}`));
  assert.deepEqual(h.calls.map(call => call.label), paths.map(([, label]) => label));
});

test("HTTP router extracts mission, incident, custody and outbox identifiers", async () => {
  const h = handlers();
  const router = createRunnerApiRouter(h.deps);
  await router(new Request(`https://api.runner.test/v1/missions/${missionId}/tracking`));
  await router(new Request(`https://api.runner.test/v1/missions/${missionId}/events?after=10`));
  await router(new Request(`https://api.runner.test/v1/missions/${missionId}/events/stream?after=10`));
  await router(new Request(`https://api.runner.test/v1/missions/${missionId}/safety-hold`, { method: "POST" }));
  await router(new Request(`https://api.runner.test/v1/missions/${missionId}/safety-hold/release`, { method: "POST" }));
  await router(new Request(`https://api.runner.test/v1/incidents/${incidentId}/transition`, { method: "POST" }));
  await router(new Request(`https://api.runner.test/v1/incidents/${incidentId}/timeline`));
  await router(new Request(`https://api.runner.test/v1/operations/outbox/dead-letters/${missionId}/replay`, { method: "POST" }));
  await router(new Request("https://api.runner.test/v1/custody/challenges", { method: "POST" }));
  await router(new Request(`https://api.runner.test/v1/custody/challenges/${challengeId}/confirm`, { method: "POST" }));
  assert.deepEqual(h.calls.map(call => [call.label, call.args[1]]), [
    ["missionTracking", missionId], ["missionEvents", missionId],
    ["missionEventStream", missionId], ["placeSafetyHold", missionId],
    ["releaseSafetyHold", missionId],
    ["transitionIncident", incidentId], ["incidentTimeline", incidentId], ["outboxReplay", missionId],
    ["custodyIssue", undefined], ["custodyConfirm", challengeId],
  ]);
});

test("HTTP router routes targeted dispatcher offer commands with the selected leg ID",async()=>{
  const h=handlers();
  const router=createRunnerApiRouter(h.deps);
  const legId="11111111-1111-4111-8111-111111111111";
  await router(new Request(`https://api.runner.test/v1/operations/dispatch-legs/${legId}/offers`,{method:"POST"}));
  assert.equal(h.calls.length,1);
  assert.equal(h.calls[0].label,"createDispatcherOffer");
  assert.equal(h.calls[0].args[1],legId);
});
test("HTTP router does not route malformed identifiers or unknown paths", async () => {
  const h = handlers();
  const router = createRunnerApiRouter(h.deps);
  const malformed = await router(new Request("https://api.runner.test/v1/missions/not-a-uuid/tracking"));
  const unknown = await router(new Request("https://api.runner.test/v1/admin"));
  assert.equal(malformed.status, 404);
  assert.equal(unknown.status, 404);
  assert.equal(h.calls.length, 0);
});


test("HTTP router extracts dispatch leg ID for candidate recommendations",async()=>{
  const h=handlers();
  const router=createRunnerApiRouter(h.deps);
  await router(new Request("https://api.runner.test/v1/operations/dispatch-legs/11111111-1111-4111-8111-111111111111/candidates?limit=5"));
  assert.equal(h.calls.length,1);
  assert.equal(h.calls[0].label,"dispatcherCandidateRecommendations");
  assert.equal(h.calls[0].args[1],"11111111-1111-4111-8111-111111111111");
});
