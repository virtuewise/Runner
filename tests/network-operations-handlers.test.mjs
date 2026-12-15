import test from "node:test";
import assert from "node:assert/strict";
import { createNetworkOperationsHandlers } from "../src/api/network-operations-handlers.ts";

const now="2026-11-26T12:00:00.000Z";
function fixture(principal) {
  const calls=[];
  const handlers=createNetworkOperationsHandlers({
    async authenticate(){return principal;},
    availabilityRepository:{async recordLocation(input){calls.push(["location",input.runnerId,input.location.sequence]);return "recorded";},async getLocationSharing(){calls.push("consent-read");return true;},async setLocationSharing(input){calls.push(["consent-write",input.runnerId,input.enabled]);},async setAvailability(input){calls.push(["availability",input.runnerId,input.window.status]);}},
    incidentRepository:{async transaction(work){return work({
      async createIncident(input){calls.push(["incident-report",input.actor.actorId]);return {incident:{
        id:input.id,missionId:input.missionId,legId:input.legId,reporterId:input.actor.actorId,reporterRole:input.actor.role,
        category:input.category,severity:input.severity,status:"open",title:input.title,description:input.description,
        evidenceRefs:input.evidenceRefs,assignedOperatorId:null,resolutionCode:null,resolutionNote:null,
        createdAt:input.now,updatedAt:input.now,resolvedAt:null,version:1,
      },replayed:false};},
      async loadIncidentForUpdate(){return null;},async hasIncidentEvent(){return false;},
      async saveIncident(){return true;},async appendIncidentEvent(){},
      async placeMissionSafetyHold(input){calls.push(["safety-hold",input.actor.actorId]);return "placed";},
      async releaseMissionSafetyHold(input){calls.push(["safety-release",input.actor.actorId,input.expectedVersion]);return "released";},
    });}},
    incidentTimeline:async input=>{calls.push(["incident-timeline",input.principal.actorId,input.incidentId]);return [{sequence:1,actorId:"trust",actorRole:"trust_operator",eventType:"incident.triaged",payload:{status:"triaged"},occurredAt:now}];},
    executionRepository:{async transaction(work){return work({
      async lockDispatchIdempotency(){},
      async findOfferByIdempotencyKey(){return null;},
      async lockNextOpenLeg(){return null;},
      async lockDispatchLeg(id){calls.push(["lock-dispatch-leg",id]);return {
        id,missionId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",legNumber:1,status:"open",
        originCountry:"ZA",destinationCountry:"ZA",requiredCapabilities:["sealed_parcel"],requiredVehicleClass:"car",
        serviceWindowStart:"2026-11-26T10:00:00.000Z",serviceWindowEnd:"2026-11-26T14:00:00.000Z",version:1,
      };},
      async findCandidates(){return ["bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"];},
      async loadRunner(){return {runnerId:"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",identityVerified:true,
        qualified:true,active:true,capabilities:["sealed_parcel"],vehicleClass:"car",approvedJurisdictions:["ZA"],
        availableFrom:"2026-11-26T09:00:00.000Z",availableUntil:"2026-11-26T15:00:00.000Z",
        activeLegCount:0,capacity:1};},
      async createOffer(offer){calls.push(["create-offer",offer.runnerId]);},
      async appendEvent(event){calls.push(["dispatch-event",event.type]);},
      async enqueueOutbox(event){calls.push(["dispatch-outbox",event.eventType]);},
      async loadOfferForUpdate(id){return {id,legId:"leg",missionId:"mission",runnerId:"runner",
        status:"offered",expiresAt:"2026-11-26T12:02:00.000Z",createdAt:now,version:1};},
      async acceptOffer(){calls.push("accepted");return true;},
      async declineOffer(){calls.push("declined");return true;},
      async recordOfferEvent(){},
    });}},
    queries:{
      async getRunnerAvailability(input){calls.push(["availability-read",input.authenticatedRunnerId]);return [];},
      async getRunnerOfferInbox(input){calls.push(["inbox",input.authenticatedRunnerId]);return [];},
      async getRunnerAssignedWork(input){calls.push(["assignments",input.authenticatedRunnerId,input.limit]);return [];},
      async getMissionTracking(input){calls.push(["tracking",input.principal.actorId]);return {missionId:input.missionId};},
      async getMissionEvents(input){calls.push(["mission-events",input.principal.actorId,input.afterSequence,input.limit]);return {events:[],hasMore:false,nextCursor:null};},
      async getDispatcherQueue(input){calls.push(["queue",input.principal.actorId,input.limit]);return [];},
      async getDispatcherCandidateRecommendations(input){calls.push(["candidate-recommendations",input.principal.actorId,input.legId,input.limit]);return {
        legId:input.legId,asOf:now,rankingBasis:"workload_only",
        distanceDisclaimer:"Straight-line distance only; not road distance or ETA",recommendations:[],
      };},
      async getIncidentQueue(input){calls.push(["incident-queue",input.principal.actorId,input.limit]);return [];},
    },
    now:()=>now,
  });
  return {handlers,calls};
}
test("Runner offer inbox requires an authenticated Runner",async()=>{
  const {handlers,calls}=fixture({actorId:"runner",role:"runner"});
  const response=await handlers.runnerOffers(new Request("https://runner.test/offers"));
  assert.equal(response.status,200);
  assert.deepEqual(calls[0],["inbox","runner"]);
});
test("non-Runner cannot read the offer inbox",async()=>{
  const {handlers,calls}=fixture({actorId:"requester",role:"requester"});
  const response=await handlers.runnerOffers(new Request("https://runner.test/offers"));
  assert.equal(response.status,403);
  assert.equal(calls.length,0);
});
test("Runner assigned work is authenticated and bounded", async () => {
  const { handlers, calls } = fixture({ actorId: "runner", role: "runner" });
  const response = await handlers.runnerAssignments(new Request("https://runner.test/assignments?limit=25"));
  assert.equal(response.status, 200);
  assert.deepEqual(calls[0], ["assignments", "runner", 25]);
  const denied = fixture({ actorId: "requester", role: "requester" });
  assert.equal((await denied.handlers.runnerAssignments(new Request("https://runner.test/assignments"))).status, 403);
  assert.equal(denied.calls.length, 0);
});
test("Runner accept command uses authenticated identity, not body identity",async()=>{
  const {handlers,calls}=fixture({actorId:"runner",role:"runner"});
  const response=await handlers.respondToOffer(new Request("https://runner.test/offers/respond",{
    method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({offerId:"offer",decision:"accept",runnerId:"attacker"}),
  }));
  assert.equal(response.status,200);
  assert.deepEqual(calls,["accepted"]);
});
test("invalid offer decisions are rejected before persistence",async()=>{
  const {handlers,calls}=fixture({actorId:"runner",role:"runner"});
  const response=await handlers.respondToOffer(new Request("https://runner.test/offers/respond",{
    method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({offerId:"offer",decision:"assign"}),
  }));
  assert.equal(response.status,400);
  assert.equal(calls.length,0);
});
test("dispatcher queue requires a dispatcher or trust operator principal",async()=>{
  const {handlers,calls}=fixture({actorId:"runner",role:"runner"});
  const response=await handlers.dispatcherQueue(new Request("https://runner.test/operations/queue"));
  assert.equal(response.status,403);
  assert.equal(calls.length,0);
});
test("dispatcher queue validates limits and returns server-authorized queue",async()=>{
  const {handlers,calls}=fixture({actorId:"dispatcher",role:"dispatcher"});
  const invalid=await handlers.dispatcherQueue(new Request("https://runner.test/operations/queue?limit=999"));
  assert.equal(invalid.status,400);
  const valid=await handlers.dispatcherQueue(new Request("https://runner.test/operations/queue?limit=25"));
  assert.equal(valid.status,200);
  assert.deepEqual(calls,[["queue","dispatcher",25]]);
});
test("mission tracking uses the authenticated principal",async()=>{
  const {handlers,calls}=fixture({actorId:"requester",role:"requester"});
  const response=await handlers.missionTracking(new Request("https://runner.test/missions/mission"),"mission");
  assert.equal(response.status,200);
  assert.deepEqual(calls,[["tracking","requester"]]);
});

test("Runner availability read and write endpoints are scoped to the authenticated Runner",async()=>{
  const {handlers,calls}=fixture({actorId:"verified-runner",role:"runner"});
  const read=await handlers.runnerAvailability(new Request("https://runner.test/availability"));
  assert.equal(read.status,200);
  const write=await handlers.runnerAvailability(new Request("https://runner.test/availability",{
    method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({availableFrom:now,availableUntil:"2026-11-26T13:00:00.000Z",status:"unavailable",runnerId:"attacker"}),
  }));
  assert.equal(write.status,200);
  assert.deepEqual(calls,[["availability-read","verified-runner"],["availability","verified-runner","unavailable"]]);
});
test("non-Runner cannot change availability",async()=>{
  const {handlers,calls}=fixture({actorId:"requester",role:"requester"});
  const response=await handlers.runnerAvailability(new Request("https://runner.test/availability",{
    method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({availableFrom:now,availableUntil:"2026-11-26T13:00:00.000Z",status:"available"}),
  }));
  assert.equal(response.status,403);
  assert.equal(calls.length,0);
});

test("authenticated requester can report an incident without supplying reporter identity",async()=>{
  const {handlers,calls}=fixture({actorId:"requester-auth",role:"requester"});
  const response=await handlers.reportIncident(new Request("https://runner.test/incidents",{
    method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({missionId:"mission",idempotencyKey:"incident-1",category:"delay",severity:"medium",
      title:"Mission delayed",description:"Pickup window has been missed.",reporterId:"attacker"}),
  }));
  assert.equal(response.status,200);
  assert.deepEqual(calls,[["incident-report","requester-auth"]]);
});
test("only trust operators can transition incidents and place safety holds",async()=>{
  const {handlers,calls}=fixture({actorId:"runner",role:"runner"});
  const transition=await handlers.transitionIncident(new Request("https://runner.test/incidents/1",{
    method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({incidentId:"1",expectedVersion:1,nextStatus:"triaged",idempotencyKey:"triage-1"}),
  }));
  const hold=await handlers.placeSafetyHold(new Request("https://runner.test/missions/1/safety-hold",{
    method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({missionId:"mission",reason:"safety issue",idempotencyKey:"safety-hold-handler-0001"}),
  }));
  assert.equal(transition.status,403);assert.equal(hold.status,403);assert.equal(calls.length,0);
});
test("trust operator can place a mission safety hold through the authenticated boundary",async()=>{
  const {handlers,calls}=fixture({actorId:"trust-operator",role:"trust_operator"});
  const response=await handlers.placeSafetyHold(new Request("https://runner.test/missions/1/safety-hold",{
    method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({missionId:"mission",reason:"Safety review required",idempotencyKey:"safety-hold-handler-0001"}),
  }));
  assert.equal(response.status,200);
  assert.deepEqual(calls,[["safety-hold","trust-operator"]]);
});

test("incident queue is restricted to trust operators",async()=>{
  const denied=fixture({actorId:"dispatcher",role:"dispatcher"});
  const response=await denied.handlers.incidentQueue(new Request("https://runner.test/operations/incidents"));
  assert.equal(response.status,403);assert.equal(denied.calls.length,0);
  const allowed=fixture({actorId:"trust",role:"trust_operator"});
  const ok=await allowed.handlers.incidentQueue(new Request("https://runner.test/operations/incidents?limit=20"));
  assert.equal(ok.status,200);
  assert.deepEqual(allowed.calls,[["incident-queue","trust",20]]);
});

test("Runner can read and change only their own active-mission location consent",async()=>{
  const {handlers,calls}=fixture({actorId:"authenticated-runner",role:"runner"});
  const read=await handlers.runnerLocationSharing(new Request("https://runner.test/location-sharing"));
  assert.equal(read.status,200);
  const write=await handlers.runnerLocationSharing(new Request("https://runner.test/location-sharing",{
    method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({enabled:false,runnerId:"attacker"}),
  }));
  assert.equal(write.status,200);
  assert.deepEqual(calls,["consent-read",["consent-write","authenticated-runner",false]]);
});

test("incident and safety-hold handlers bind path identifiers and reject conflicting body identifiers",async()=>{
  const {handlers,calls}=fixture({actorId:"trust-operator",role:"trust_operator"});
  const mismatchTransition=await handlers.transitionIncident(new Request("https://runner.test/incidents/path-id/transition",{
    method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({incidentId:"body-id",expectedVersion:1,nextStatus:"triaged",idempotencyKey:"triage-path-1"}),
  }),"path-id");
  const mismatchHold=await handlers.placeSafetyHold(new Request("https://runner.test/missions/path-id/safety-hold",{
    method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({missionId:"body-id",reason:"Safety review required",idempotencyKey:"hold-path-1"}),
  }),"path-id");
  assert.equal(mismatchTransition.status,400);
  assert.equal(mismatchHold.status,400);
  assert.equal(calls.length,0);
});

test("Runner location ingestion derives identity from authentication and records a valid fresh snapshot",async()=>{
  const {handlers,calls}=fixture({actorId:"verified-runner",role:"runner"});
  const response=await handlers.runnerLocation(new Request("https://runner.test/v1/runner/location",{
    method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({latitude:-26.2041,longitude:28.0473,accuracyMetres:12,
      capturedAt:now,sequence:4,runnerId:"attacker"}),
  }));
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{status:"recorded"});
  assert.deepEqual(calls,[["location","verified-runner",4]]);
});

test("non-Runner location ingestion is forbidden and invalid fixes are rejected",async()=>{
  const denied=fixture({actorId:"requester",role:"requester"});
  const body={latitude:-26.2041,longitude:28.0473,accuracyMetres:12,capturedAt:now,sequence:1};
  const forbidden=await denied.handlers.runnerLocation(new Request("https://runner.test/v1/runner/location",{
    method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body),
  }));
  assert.equal(forbidden.status,403);
  assert.equal(denied.calls.length,0);

  const allowed=fixture({actorId:"runner",role:"runner"});
  const invalid=await allowed.handlers.runnerLocation(new Request("https://runner.test/v1/runner/location",{
    method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({...body,latitude:120}),
  }));
  assert.equal(invalid.status,422);
  assert.equal(allowed.calls.length,0);
});


test("incident timeline requires authentication and delegates participant authorization to the read model",async()=>{
  const denied=fixture(null);
  const unauthenticated=await denied.handlers.incidentTimeline(new Request("https://runner.test/v1/incidents/00000000-0000-4000-8000-000000000001/timeline"),"00000000-0000-4000-8000-000000000001");
  assert.equal(unauthenticated.status,401);
  const allowed=fixture({actorId:"trust",role:"trust_operator"});
  const response=await allowed.handlers.incidentTimeline(new Request("https://runner.test/v1/incidents/00000000-0000-4000-8000-000000000001/timeline"),"00000000-0000-4000-8000-000000000001");
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{events:[{sequence:1,actorId:"trust",actorRole:"trust_operator",eventType:"incident.triaged",payload:{status:"triaged"},occurredAt:now}]});
  assert.deepEqual(allowed.calls,[["incident-timeline","trust","00000000-0000-4000-8000-000000000001"]]);
  const invalid=await allowed.handlers.incidentTimeline(new Request("https://runner.test/timeline"),"not-a-uuid");
  assert.equal(invalid.status,400);
});


test("safety hold rejects malformed reason and idempotency key at the HTTP boundary",async()=>{
  const {handlers,calls}=fixture({actorId:"trust-operator",role:"trust_operator"});
  const shortReason=await handlers.placeSafetyHold(new Request("https://runner.test/missions/1/safety-hold",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({missionId:"mission",reason:"x",idempotencyKey:"safety-hold-handler-0001"})}));
  const shortKey=await handlers.placeSafetyHold(new Request("https://runner.test/missions/1/safety-hold",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({missionId:"mission",reason:"Safety review required",idempotencyKey:"short"})}));
  assert.equal(shortReason.status,400);
  assert.equal(shortKey.status,400);
  assert.equal(calls.length,0);
});

test("only Trust operators can release a safety hold and release requires fresh versioned evidence",async()=>{
 const denied=fixture({actorId:"dispatcher",role:"dispatcher"});
 const forbidden=await denied.handlers.releaseSafetyHold(new Request("https://runner.test/missions/mission/safety-hold/release",{
  method:"POST",headers:{"content-type":"application/json"},
  body:JSON.stringify({expectedVersion:4,justification:"Safety inspection completed.",idempotencyKey:"safety-release-handler-001"}),
 }),"mission");
 assert.equal(forbidden.status,403);assert.equal(denied.calls.length,0);
 const allowed=fixture({actorId:"trust",role:"trust_operator"});
 const invalid=await allowed.handlers.releaseSafetyHold(new Request("https://runner.test/missions/mission/safety-hold/release",{
  method:"POST",headers:{"content-type":"application/json"},
  body:JSON.stringify({expectedVersion:0,justification:"Safety inspection completed.",idempotencyKey:"safety-release-handler-001"}),
 }),"mission");
 assert.equal(invalid.status,400);
 const response=await allowed.handlers.releaseSafetyHold(new Request("https://runner.test/missions/mission/safety-hold/release",{
  method:"POST",headers:{"content-type":"application/json"},
  body:JSON.stringify({expectedVersion:4,justification:"Safety inspection completed.",idempotencyKey:"safety-release-handler-001"}),
 }),"mission");
 assert.equal(response.status,200);
 assert.deepEqual(allowed.calls,[["safety-release","trust",4]]);
});


test("mission event replay authenticates, validates cursors and delegates participant scoping", async () => {
  const denied = fixture(null);
  const unauthenticated = await denied.handlers.missionEvents(
    new Request("https://runner.test/v1/missions/mission/events"), "mission",
  );
  assert.equal(unauthenticated.status, 401);
  assert.equal(denied.calls.length, 0);

  const allowed = fixture({ actorId: "requester-auth", role: "requester" });
  for (const cursor of ["-1", "", "1.5", "1e2", "9007199254740992"]) {
    const invalid = await allowed.handlers.missionEvents(
      new Request(`https://runner.test/v1/missions/mission/events?after=${cursor}`), "mission",
    );
    assert.equal(invalid.status, 400);
  }
  const response = await allowed.handlers.missionEvents(
    new Request("https://runner.test/v1/missions/mission/events?after=12&limit=25"), "mission",
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { events: [], hasMore: false, nextCursor: null });
  assert.deepEqual(allowed.calls, [["mission-events", "requester-auth", 12, 25]]);
});

test("mission event stream authenticates and resumes from Last-Event-ID", async () => {
  const allowed = fixture({ actorId: "requester-auth", role: "requester" });
  const abort = new AbortController();
  const response = await allowed.handlers.missionEventStream(new Request(
    "https://runner.test/v1/missions/mission/events/stream?after=2",
    { headers: { "last-event-id": "12" }, signal: abort.signal },
  ), "mission");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "text/event-stream; charset=utf-8");
  const reader = response.body.getReader();
  const pending = reader.read();
  await new Promise(resolve => setImmediate(resolve));
  abort.abort();
  const result = await pending;
  assert.equal(result.done, true);
  assert.deepEqual(allowed.calls, [["mission-events", "requester-auth", 12, 100]]);
});

test("mission event stream rejects malformed cursors and unauthenticated callers", async () => {
  const allowed = fixture({ actorId: "requester-auth", role: "requester" });
  const invalid = await allowed.handlers.missionEventStream(new Request(
    "https://runner.test/v1/missions/mission/events/stream?after=1.5",
  ), "mission");
  assert.equal(invalid.status, 400);
  assert.equal(allowed.calls.length, 0);

  const denied = fixture(null);
  const response = await denied.handlers.missionEventStream(new Request(
    "https://runner.test/v1/missions/mission/events/stream",
  ), "mission");
  assert.equal(response.status, 401);
  assert.equal(denied.calls.length, 0);
});


test("dispatcher can issue a short-lived offer to an explicitly selected eligible Runner",async()=>{
  const {handlers,calls}=fixture({actorId:"cccccccc-cccc-4ccc-8ccc-cccccccccccc",role:"dispatcher"});
  const response=await handlers.createDispatcherOffer(new Request("https://runner.test/v1/operations/dispatch-legs/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/offers",{
    method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({runnerId:"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",idempotencyKey:"dispatch-offer-handler-001"}),
  }),"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  assert.equal(response.status,201);
  const payload=await response.json();
  assert.equal(payload.offer.status,"offered");
  assert.equal(payload.offer.runnerId,"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
  assert.ok(calls.some(call=>Array.isArray(call)&&call[0]==="create-offer"));
});
test("only dispatchers and trust operators can create offers and malformed commands fail closed",async()=>{
  const denied=fixture({actorId:"runner",role:"runner"});
  const body={runnerId:"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",idempotencyKey:"dispatch-offer-handler-002"};
  const forbidden=await denied.handlers.createDispatcherOffer(new Request("https://runner.test/offers",{
    method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body),
  }),"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  assert.equal(forbidden.status,403);assert.equal(denied.calls.length,0);
  const allowed=fixture({actorId:"dispatcher",role:"dispatcher"});
  const invalid=await allowed.handlers.createDispatcherOffer(new Request("https://runner.test/offers",{
    method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...body,idempotencyKey:"short"}),
  }),"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  assert.equal(invalid.status,400);assert.equal(allowed.calls.length,0);
  const extraField=await allowed.handlers.createDispatcherOffer(new Request("https://runner.test/offers",{
    method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...body,dispatcherId:"attacker"}),
  }),"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  assert.equal(extraField.status,400);assert.equal(allowed.calls.length,0);
});
test("dispatcher candidate recommendations require a dispatcher or trust operator and use the path leg ID",async()=>{
  const {handlers,calls}=fixture({actorId:"dispatcher-1",role:"dispatcher"});
  const response=await handlers.dispatcherCandidateRecommendations(
    new Request("https://runner.test/v1/operations/dispatch-legs/leg-1/candidates?limit=12"),"leg-1");
  assert.equal(response.status,200);
  assert.deepEqual(calls[0],["candidate-recommendations","dispatcher-1","leg-1",12]);
  const denied=fixture({actorId:"runner-1",role:"runner"});
  const forbidden=await denied.handlers.dispatcherCandidateRecommendations(
    new Request("https://runner.test/v1/operations/dispatch-legs/leg-1/candidates"),"leg-1");
  assert.equal(forbidden.status,403);
  assert.equal(denied.calls.length,0);
});

test("dispatcher candidate recommendations reject invalid limits and non-GET requests",async()=>{
  const {handlers,calls}=fixture({actorId:"dispatcher-1",role:"dispatcher"});
  const invalid=await handlers.dispatcherCandidateRecommendations(
    new Request("https://runner.test/v1/operations/dispatch-legs/leg-1/candidates?limit=51"),"leg-1");
  const method=await handlers.dispatcherCandidateRecommendations(
    new Request("https://runner.test/v1/operations/dispatch-legs/leg-1/candidates",{method:"POST"}),"leg-1");
  assert.equal(invalid.status,400);
  assert.equal(method.status,405);
  assert.equal(calls.length,0);
});
