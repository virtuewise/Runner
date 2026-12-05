import test from "node:test";
import assert from "node:assert/strict";
import { getIncidentTimeline, listTrustIncidents } from "../src/domain/mission/incident-operations-queries.ts";

const incidentRow={
  id:"00000000-0000-4000-8000-000000000001",mission_id:"00000000-0000-4000-8000-000000000002",
  leg_id:null,reporter_id:"reporter-1",reporter_role:"requester",category:"damage",severity:"high",status:"open",
  title:"Parcel damaged",description:"Outer package is damaged",evidence_refs:["evidence-1"],
  assigned_operator_id:null,resolution_code:null,resolution_note:null,created_at:"2026-12-05T10:00:00.000Z",
  updated_at:"2026-12-05T10:00:00.000Z",resolved_at:null,version:1,
};
function poolWith(handler){
  let released=false;
  return {get released(){return released;},async connect(){return{
    async query(sql,values){return handler(sql,values);},
    release(){released=true;},
  };}};
}

test("trust queue is role-gated, bounded and uses a stable descending cursor",async()=>{
  const pool=poolWith((sql,values)=>{
    assert.match(sql,/order by i\.created_at desc,i\.id desc limit \$6/);
    assert.equal(values[5],31);
    return {rows:[incidentRow]};
  });
  const page=await listTrustIncidents({pool,actor:{actorId:"operator-1",role:"trust_operator"}});
  assert.equal(page.items.length,1);
  assert.equal(page.items[0].missionId,incidentRow.mission_id);
  assert.equal(page.nextCursor,null);
  assert.equal(pool.released,true);
  await assert.rejects(()=>listTrustIncidents({pool,actor:{actorId:"runner-1",role:"runner"}}),/Forbidden/);
  await assert.rejects(()=>listTrustIncidents({pool,actor:{actorId:"operator-1",role:"trust_operator"},filter:{limit:101}}),/page size/);
});

test("queue requests one extra row and emits a continuation cursor",async()=>{
  const pool=poolWith((sql,values)=>{
    assert.equal(values[5],3);
    return {rows:[incidentRow,{...incidentRow,id:"00000000-0000-4000-8000-000000000003"},{...incidentRow,id:"00000000-0000-4000-8000-000000000004"}]};
  });
  const page=await listTrustIncidents({pool,actor:{actorId:"operator-1",role:"trust_operator"},filter:{limit:2}});
  assert.equal(page.items.length,2);
  assert.deepEqual(page.nextCursor,{createdAt:"2026-12-05T10:00:00.000Z",id:"00000000-0000-4000-8000-000000000003"});
});

test("timeline is returned only after participant or trust-operator authorization",async()=>{
  const pool=poolWith(sql=>{
    if(sql.includes("as allowed"))return {rows:[{allowed:true}]};
    return {rows:[{sequence:1,actor_id:"reporter-1",actor_role:"requester",event_type:"incident.reported",payload:{category:"damage"},occurred_at:"2026-12-05T10:00:00.000Z"}]};
  });
  const timeline=await getIncidentTimeline({pool,actor:{actorId:"reporter-1",role:"requester"},incidentId:incidentRow.id});
  assert.equal(timeline?.[0].eventType,"incident.reported");
  assert.equal(timeline?.[0].sequence,1);
  const denied=poolWith(sql=>sql.includes("as allowed")?{rows:[{allowed:false}]}:{rows:[]});
  await assert.rejects(()=>getIncidentTimeline({pool:denied,actor:{actorId:"other",role:"runner"},incidentId:incidentRow.id}),/Forbidden/);
  const missing=poolWith(()=>({rows:[]}));
  assert.equal(await getIncidentTimeline({pool:missing,actor:{actorId:"other",role:"runner"},incidentId:incidentRow.id}),null);
});
