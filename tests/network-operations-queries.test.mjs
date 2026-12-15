import test from "node:test";
import assert from "node:assert/strict";
import { createPostgresNetworkOperationsQueries } from "../src/domain/mission/network-operations-queries.ts";

test("Runner inbox is scoped to the authenticated Runner and excludes expired/non-open offers", async () => {
  let query, values;
  const queries=createPostgresNetworkOperationsQueries({async query(sql,args){query=sql;values=args;return {rows:[{
    offer_id:"offer",mission_id:"mission",leg_id:"leg",expires_at:"2026-11-26T12:01:00Z",
    created_at:"2026-11-26T12:00:00Z",category:"parcel",pickup:{locality:"A"},destination:{locality:"B"},
    declared_value_minor:"1200",currency:"ZAR",leg_number:1,leg_status:"open",
    service_window_start:null,service_window_end:null,
  }]};}});
  const inbox=await queries.getRunnerOfferInbox({authenticatedRunnerId:"verified-server-runner",now:"2026-11-26T12:00:00Z"});
  assert.equal(values[0],"verified-server-runner");
  assert.ok(query.includes("o.runner_id=$1"));
  assert.ok(query.includes("o.expires_at>$2"));
  assert.equal(inbox[0].declaredValueMinor,1200);
  assert.equal(inbox[0].status,"offered");
});

test("Runner assigned work is scoped to the authenticated Runner and exposes the server next action", async () => {
  let query, values;
  const queries = createPostgresNetworkOperationsQueries({ async query(sql, args) {
    query = sql; values = args;
    return { rows: [{
      mission_id: "mission", mission_status: "at_pickup", mission_version: "7", category: "parcel",
      pickup: { locality: "A" }, destination: { locality: "B" }, leg_id: "leg", leg_number: "1",
      leg_status: "at_pickup", service_window_start: "2026-11-26T12:00:00Z", service_window_end: null,
      next_action: "verify_pickup", location_sharing_enabled: true,
    }] };
  } });
  const assignments = await queries.getRunnerAssignedWork({
    authenticatedRunnerId: "runner-auth", now: "2026-11-26T12:00:00Z", limit: 25,
  });
  assert.equal(values[0], "runner-auth");
  assert.equal(values[1], 25);
  assert.match(query, /l\.assigned_runner_id=\$1/);
  assert.match(query, /l\.status not in/);
  assert.equal(assignments[0].missionVersion, 7);
  assert.equal(assignments[0].nextAction, "verify_pickup");
  assert.equal(assignments[0].locationSharingEnabled, true);
});

test("mission tracking rejects unauthorized requester and Runner principals by returning no record", async () => {
  let calls=0;
  const queries=createPostgresNetworkOperationsQueries({async query(){calls++;return {rows:[]};}});
  const result=await queries.getMissionTracking({
    principal:{actorId:"unrelated-user",role:"requester"},missionId:"mission",now:"2026-11-26T12:00:00Z",
  });
  assert.equal(result,null);
  assert.equal(calls,1);
});

test("mission tracking only returns consented, unexpired location snapshots", async () => {
  let count=0;
  const queries=createPostgresNetworkOperationsQueries({async query(sql){
    count++;
    if(count===1)return {rows:[{id:"mission",status:"in_custody",version:3,created_at:"2026-11-26T12:00:00Z",
      updated_at:"2026-11-26T12:01:00Z",pickup:{},destination:{}}]};
    if(count===2){assert.ok(sql.includes("s.expires_at>$2"));assert.ok(sql.includes("s.captured_at<=$2"));assert.ok(sql.includes("s.expires_at>s.captured_at"));assert.match(sql,/consent.enabled=true/);return {rows:[{
      leg_id:"leg",leg_number:1,status:"in_custody",assigned_runner_id:"runner",origin:{},destination:{},
      service_window_start:null,service_window_end:null,location_latitude:-26.2,location_longitude:28.0,
      location_accuracy_metres:10,location_captured_at:"2026-11-26T12:00:30Z",location_expires_at:"2026-11-26T12:05:00Z",
    }]};}
    return {rows:[]};
  }});
  const result=await queries.getMissionTracking({
    principal:{actorId:"requester",role:"requester"},missionId:"mission",now:"2026-11-26T12:01:00Z",
  });
  assert.equal(result.legs[0].location.latitude,-26.2);
  assert.equal(result.events.length,0);
});

test("Runner principals cannot read dispatcher queue", async () => {
  let called=false;
  const queries=createPostgresNetworkOperationsQueries({async query(){called=true;return {rows:[]};}});
  await assert.rejects(()=>queries.getDispatcherQueue({
    principal:{actorId:"runner",role:"runner"},now:"2026-11-26T12:00:00Z",
  }),/Dispatcher role required/);
  assert.equal(called,false);
});

test("dispatcher queue is ordered to surface safety holds and only exposes fresh consented location", async () => {
  let sql,values;
  const queries=createPostgresNetworkOperationsQueries({async query(q,args){sql=q;values=args;return {rows:[]};}});
  await queries.getDispatcherQueue({
    principal:{actorId:"dispatcher",role:"dispatcher"},now:"2026-11-26T12:00:00Z",limit:75,
  });
  assert.match(sql,/safety_hold/);
  assert.ok(sql.includes("s.expires_at>$1"));
  assert.ok(sql.includes("s.captured_at<=$1"));
  assert.ok(sql.includes("s.expires_at>s.captured_at"));
  assert.match(sql,/s.captured_at>\$1::timestamptz/);
  assert.match(sql,/consent.enabled=true/);
  assert.equal(values[1],75);
});

test("Runner availability query is scoped to authenticated identity and excludes elapsed windows",async()=>{
  let sql,values;
  const queries=createPostgresNetworkOperationsQueries({async query(q,args){sql=q;values=args;return {rows:[{
    id:"window",available_from:"2026-11-26T12:00:00Z",available_until:"2026-11-26T13:00:00Z",status:"available",
  }]};}});
  const windows=await queries.getRunnerAvailability({authenticatedRunnerId:"runner-auth",now:"2026-11-26T12:00:00Z"});
  assert.equal(values[0],"runner-auth");
  assert.ok(sql.includes("available_until>$2"));
  assert.equal(windows[0].status,"available");
});

test("incident queue is trust-operator only and prioritizes highest severity",async()=>{
  let sql,values;
  const queries=createPostgresNetworkOperationsQueries({async query(q,args){sql=q;values=args;return {rows:[{
    incident_id:"incident",mission_id:"mission",mission_status:"safety_hold",mission_version:8,leg_id:null,category:"safety",severity:"critical",status:"open",
    title:"Immediate risk",description:"Risk requires review.",reporter_role:"runner",created_at:"2026-11-26T12:00:00Z",
    updated_at:"2026-11-26T12:00:00Z",version:1,assigned_operator_id:null,evidence_refs:["ref_001"],
  }]};}});
  await assert.rejects(()=>queries.getIncidentQueue({principal:{actorId:"dispatcher",role:"dispatcher"},now:"2026-11-26T12:00:00Z"}),/Trust operator role required/);
  const items=await queries.getIncidentQueue({principal:{actorId:"trust",role:"trust_operator"},now:"2026-11-26T12:00:00Z",limit:10});
  assert.ok(sql.includes("when 'critical' then 0"));
  assert.equal(values[0],10);assert.equal(items[0].severity,"critical");
  assert.equal(items[0].missionStatus,"safety_hold");assert.equal(items[0].missionVersion,8);
  assert.match(sql,/join public\.missions m on m\.id=i\.mission_id/);
  assert.match(sql,/or m\.status='safety_hold'/,"held missions remain recoverable after their incident is closed");
});


test("mission event replay is authorized, ordered and returns a bounded continuation cursor", async () => {
  const calls = [];
  const queries = createPostgresNetworkOperationsQueries({ async query(sql, values) {
    calls.push({ sql, values });
    if (calls.length === 1) return { rows: [{ id: "mission" }] };
    return { rows: [
      { event_id: "event-2", sequence: "2", actor_role: "runner", event_type: "mission.picked_up",
        from_status: "assigned", to_status: "in_custody", occurred_at: "2026-11-26T12:02:00Z" },
      { event_id: "event-3", sequence: "3", actor_role: "system", event_type: "mission.updated",
        from_status: "in_custody", to_status: "in_custody", occurred_at: "2026-11-26T12:03:00Z" },
      { event_id: "event-4", sequence: "4", actor_role: "dispatcher", event_type: "mission.routed",
        from_status: "in_custody", to_status: "en_route_to_destination", occurred_at: "2026-11-26T12:04:00Z" },
    ] };
  }});
  const page = await queries.getMissionEvents({
    principal: { actorId: "requester-auth", role: "requester" },
    missionId: "mission", afterSequence: 1, limit: 2,
  });
  assert.match(calls[0].sql, /m\.requester_id=\$2/);
  assert.deepEqual(calls[0].values, ["mission", "requester-auth"]);
  assert.match(calls[1].sql, /sequence>\$2/);
  assert.match(calls[1].sql, /order by sequence asc limit \$3/);
  assert.deepEqual(calls[1].values, ["mission", 1, 3]);
  assert.deepEqual(page.events.map(event => event.sequence), [2, 3]);
  assert.equal(page.hasMore, true);
  assert.equal(page.nextCursor, 3);
  assert.equal(page.events[0].eventId, "event-2");
});

test("mission event replay returns no record for unauthorized participants and rejects unsafe bounds", async () => {
  let calls = 0;
  const queries = createPostgresNetworkOperationsQueries({ async query() { calls++; return { rows: [] }; } });
  const missing = await queries.getMissionEvents({
    principal: { actorId: "unrelated", role: "runner" }, missionId: "mission", afterSequence: 0,
  });
  assert.equal(missing, null);
  assert.equal(calls, 1);
  await assert.rejects(() => queries.getMissionEvents({
    principal: { actorId: "requester", role: "requester" }, missionId: "mission", afterSequence: -1,
  }), /Invalid mission event replay query/);
  await assert.rejects(() => queries.getMissionEvents({
    principal: { actorId: "requester", role: "requester" }, missionId: "mission", afterSequence: 0, limit: 101,
  }), /Invalid mission event replay query/);
});

test("dispatcher queue distinguishes fresh, stale and unavailable consented Runner locations without exposing stale coordinates", async () => {
  let sql;
  const queries = createPostgresNetworkOperationsQueries({ async query(q) {
    sql = q;
    return { rows: [
      {
        mission_id: "mission-fresh", mission_status: "runner_en_route", mission_created_at: "2026-11-26T11:00:00Z",
        category: "parcel", pickup: {}, destination: {}, leg_id: "leg-fresh", leg_number: 1, leg_status: "runner_en_route",
        service_window_start: null, service_window_end: null, assigned_runner_id: "runner-fresh",
        active_offer_id: null, active_offer_status: null, offer_expires_at: null,
        runner_location_status: "fresh", location_latitude: -26.2, location_longitude: 28.0,
        location_accuracy_metres: 10, location_captured_at: "2026-11-26T11:59:30Z", location_expires_at: "2026-11-26T12:04:30Z",
      },
      {
        mission_id: "mission-stale", mission_status: "runner_en_route", mission_created_at: "2026-11-26T10:00:00Z",
        category: "parcel", pickup: {}, destination: {}, leg_id: "leg-stale", leg_number: 1, leg_status: "runner_en_route",
        service_window_start: null, service_window_end: null, assigned_runner_id: "runner-stale",
        active_offer_id: null, active_offer_status: null, offer_expires_at: null,
        runner_location_status: "stale", location_latitude: null, location_longitude: null,
        location_accuracy_metres: null, location_captured_at: null, location_expires_at: "2026-11-26T11:55:00Z",
      },
      {
        mission_id: "mission-private", mission_status: "assigned", mission_created_at: "2026-11-26T09:00:00Z",
        category: "parcel", pickup: {}, destination: {}, leg_id: "leg-private", leg_number: 1, leg_status: "assigned",
        service_window_start: null, service_window_end: null, assigned_runner_id: "runner-private",
        active_offer_id: null, active_offer_status: null, offer_expires_at: null,
        runner_location_status: "not_shared", location_latitude: null, location_longitude: null,
        location_accuracy_metres: null, location_captured_at: null, location_expires_at: null,
      },
    ] };
  }});
  const queue = await queries.getDispatcherQueue({
    principal: { actorId: "dispatcher", role: "dispatcher" }, now: "2026-11-26T12:00:00Z",
  });
  assert.match(sql, /consent\.enabled is distinct from true/);
  assert.match(sql, /s\.expires_at<=\$1::timestamptz/);
  assert.match(sql, /s\.captured_at<=\$1::timestamptz/);
  assert.match(sql, /s\.expires_at>s\.captured_at/);
  assert.match(sql, /case when s\.expires_at>\$1::timestamptz and s\.captured_at<=\$1::timestamptz/);
  assert.match(sql, /and s\.expires_at>s\.captured_at then s\.latitude else null end/);
  assert.equal(queue[0].runnerLocationStatus, "fresh");
  assert.equal(queue[0].runnerLocation.latitude, -26.2);
  assert.equal(queue[1].runnerLocationStatus, "stale");
  assert.equal(queue[1].runnerLocationExpiresAt, "2026-11-26T11:55:00.000Z");
  assert.equal(queue[1].runnerLocation, null, "stale coordinates must never be exposed");
  assert.equal(queue[2].runnerLocationStatus, "not_shared");
  assert.equal(queue[2].runnerLocation, null);
});


test("dispatcher location projection fails closed on invalid coordinates, accuracy and timestamps", async () => {
  const now = "2026-11-26T12:00:00Z";
  const invalidLocations = [
    { latitude: 91, longitude: 28, accuracy: 10, captured: "2026-11-26T11:59:00Z", expires: "2026-11-26T12:05:00Z" },
    { latitude: -26, longitude: 181, accuracy: 10, captured: "2026-11-26T11:59:00Z", expires: "2026-11-26T12:05:00Z" },
    { latitude: -26, longitude: 28, accuracy: 101, captured: "2026-11-26T11:59:00Z", expires: "2026-11-26T12:05:00Z" },
    { latitude: -26, longitude: 28, accuracy: 10, captured: "2026-11-26T12:01:00Z", expires: "2026-11-26T12:05:00Z" },
    { latitude: -26, longitude: 28, accuracy: 10, captured: "2026-11-26T11:59:00Z", expires: "2026-11-26T11:59:00Z" },
  ];
  const queries = createPostgresNetworkOperationsQueries({ async query() {
    return { rows: invalidLocations.map((location, index) => ({
      mission_id: `mission-${index}`, mission_status: "runner_en_route",
      mission_created_at: "2026-11-26T11:00:00Z", category: "parcel", pickup: {}, destination: {},
      leg_id: `leg-${index}`, leg_number: 1, leg_status: "runner_en_route",
      service_window_start: null, service_window_end: null, assigned_runner_id: "runner",
      active_offer_id: null, active_offer_status: null, offer_expires_at: null,
      runner_location_status: "fresh", location_latitude: location.latitude,
      location_longitude: location.longitude, location_accuracy_metres: location.accuracy,
      location_captured_at: location.captured, location_expires_at: location.expires,
    })) };
  }});
  const queue = await queries.getDispatcherQueue({
    principal: { actorId: "dispatcher", role: "dispatcher" }, now,
  });
  assert.equal(queue.length, invalidLocations.length);
  assert.ok(queue.every(item => item.runnerLocation === null),
    "invalid or temporally impossible coordinates must never cross the read-model boundary");
});


test("dispatcher candidate recommendations enforce dispatch eligibility and use consented proximity only as a workload tie-break", async () => {
  const calls=[];
  const queries=createPostgresNetworkOperationsQueries({async query(sql,args){
    calls.push({sql,args});
    return {rows:[
      {leg_id:"leg-1",pickup_latitude:"-26.2041",pickup_longitude:"28.0473",runner_id:"runner-far",
        capacity:3,committed_capacity_slots:1,location_latitude:-25.7479,location_longitude:28.2293,location_accuracy_metres:18},
      {leg_id:"leg-1",pickup_latitude:"-26.2041",pickup_longitude:"28.0473",runner_id:"runner-near",
        capacity:2,committed_capacity_slots:1,location_latitude:-26.205,location_longitude:28.048,location_accuracy_metres:12},
      {leg_id:"leg-1",pickup_latitude:"-26.2041",pickup_longitude:"28.0473",runner_id:"runner-private",
        capacity:2,committed_capacity_slots:1,location_latitude:null,location_longitude:null,location_accuracy_metres:null},
    ]};
  }});
  const result=await queries.getDispatcherCandidateRecommendations({
    principal:{actorId:"dispatcher-1",role:"dispatcher"},legId:"leg-1",now:"2026-12-08T12:00:00.000Z",limit:10,
  });
  assert.equal(calls.length,1);
  assert.equal(calls[0].args[0],"leg-1");
  assert.ok(calls[0].sql.includes("rp.identity_status='verified'"));
  assert.ok(calls[0].sql.includes("rp.qualification_status='qualified'"));
  assert.ok(calls[0].sql.includes("runner_capabilities"));
  assert.ok(calls[0].sql.includes("runner_jurisdictions"));
  assert.ok(calls[0].sql.includes("runner_availability_windows"));
  assert.ok(calls[0].sql.includes("runner_location_sharing"));
  assert.ok(calls[0].sql.includes("dispatch_offers pending"));
  assert.ok(calls[0].sql.includes("dispatch_offers existing_offer"),"a Runner with an active offer on this leg is not recommended again");
  assert.deepEqual(result.recommendations.map(candidate=>candidate.runnerId),
    ["runner-far","runner-near","runner-private"]);
  assert.equal(result.rankingBasis,"workload_only");
  assert.equal(result.recommendations[0].rank,1);
  assert.ok(result.recommendations[0].reasons.includes("active_workload_priority"));
  assert.equal(result.recommendations[0].reasons.includes("pickup_proximity_tiebreak"),false,
    "a Runner without a fresh location must not be disadvantaged by another Runner sharing location");
  assert.equal(result.recommendations[2].straightLineDistanceKm,null);
  assert.ok(result.recommendations[2].reasons.includes("location_unavailable_not_used_for_eligibility"));
  assert.equal("latitude" in result.recommendations[0],false);
  assert.match(result.distanceDisclaimer,/not road distance or ETA/);
});

test("dispatcher candidate recommendations fail closed for non-dispatch roles and invalid limits", async () => {
  const queries=createPostgresNetworkOperationsQueries({async query(){throw new Error("query must not run");}});
  await assert.rejects(()=>queries.getDispatcherCandidateRecommendations({
    principal:{actorId:"runner-1",role:"runner"},legId:"leg-1",now:"2026-12-08T12:00:00.000Z",
  }),/Dispatcher role required/);
  await assert.rejects(()=>queries.getDispatcherCandidateRecommendations({
    principal:{actorId:"dispatcher-1",role:"dispatcher"},legId:"leg-1",now:"invalid",limit:51,
  }),/Invalid dispatcher candidate recommendation query/);
});

test("dispatcher candidate recommendations return not-found for legs outside the live open dispatch window", async () => {
  let calls=0;
  const queries=createPostgresNetworkOperationsQueries({async query(){calls++;return {rows:[]};}});
  const result=await queries.getDispatcherCandidateRecommendations({
    principal:{actorId:"dispatcher-1",role:"dispatcher"},legId:"closed-leg",now:"2026-12-08T12:00:00.000Z",
  });
  assert.equal(calls,2);
  assert.equal(result,null);
});


test("proximity breaks workload ties only when every candidate in that tier has fresh consented location",async()=>{
  const queries=createPostgresNetworkOperationsQueries({async query(){
    return {rows:[
      {pickup_latitude:"-26.2041",pickup_longitude:"28.0473",runner_id:"runner-far",
        capacity:3,committed_capacity_slots:1,location_latitude:-25.7479,location_longitude:28.2293,location_accuracy_metres:18},
      {pickup_latitude:"-26.2041",pickup_longitude:28.0473,runner_id:"runner-near",
        capacity:2,committed_capacity_slots:1,location_latitude:-26.205,location_longitude:28.048,location_accuracy_metres:12},
    ]};
  }});
  const result=await queries.getDispatcherCandidateRecommendations({
    principal:{actorId:"dispatcher-1",role:"dispatcher"},legId:"leg-1",now:"2026-12-08T12:00:00.000Z",
  });
  assert.deepEqual(result.recommendations.map(candidate=>candidate.runnerId),["runner-near","runner-far"]);
  assert.ok(result.recommendations.every(candidate=>candidate.reasons.includes("pickup_proximity_tiebreak")));
  assert.equal(result.rankingBasis,"workload_then_proximity");
});
