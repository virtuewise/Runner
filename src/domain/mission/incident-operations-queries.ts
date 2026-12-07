import type { Incident, IncidentActor, IncidentCategory, IncidentSeverity, IncidentStatus } from "./incident-management.ts";

interface QueryResult<Row> { readonly rows: readonly Row[]; }
interface PgClient { query<Row = Record<string, unknown>>(sql: string, values?: unknown[]): Promise<QueryResult<Row>>; release(): void; }
export interface IncidentQueryPool { connect(): Promise<PgClient>; }
export interface IncidentQueueFilter {
  readonly status?: IncidentStatus;
  readonly severity?: IncidentSeverity;
  readonly category?: IncidentCategory;
  readonly limit?: number;
  readonly before?: { readonly createdAt: string; readonly id: string };
}
export interface IncidentQueuePage {
  readonly items: readonly Incident[];
  readonly nextCursor: { readonly createdAt: string; readonly id: string } | null;
}
export interface IncidentTimelineEntry {
  readonly sequence: number;
  readonly actorId: string;
  readonly actorRole: string;
  readonly eventType: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly occurredAt: string;
}
interface IncidentRow {
  id:string;mission_id:string;leg_id:string|null;reporter_id:string;reporter_role:Incident["reporterRole"];
  category:Incident["category"];severity:Incident["severity"];status:Incident["status"];
  title:string;description:string;evidence_refs:string[];assigned_operator_id:string|null;
  resolution_code:string|null;resolution_note:string|null;created_at:Date|string;updated_at:Date|string;
  resolved_at:Date|string|null;version:number;
}
const iso=(value:Date|string|null):string|null=>value===null?null:value instanceof Date?value.toISOString():new Date(value).toISOString();
const mapIncident=(r:IncidentRow):Incident=>({
  id:r.id,missionId:r.mission_id,legId:r.leg_id,reporterId:r.reporter_id,reporterRole:r.reporter_role,
  category:r.category,severity:r.severity,status:r.status,title:r.title,description:r.description,
  evidenceRefs:r.evidence_refs??[],assignedOperatorId:r.assigned_operator_id,resolutionCode:r.resolution_code,
  resolutionNote:r.resolution_note,createdAt:iso(r.created_at)!,updatedAt:iso(r.updated_at)!,
  resolvedAt:iso(r.resolved_at),version:Number(r.version),
});
const statuses:readonly string[]=["open","triaged","investigating","resolved","dismissed"];
const severities:readonly string[]=["low","medium","high","critical"];
const categories:readonly string[]=["safety","loss","damage","delay","custody_dispute","suspected_fraud","customs","other"];

export async function listTrustIncidents(input:{
  readonly pool:IncidentQueryPool;readonly actor:IncidentActor;readonly filter?:IncidentQueueFilter;
}):Promise<IncidentQueuePage>{
  if(input.actor.role!=="trust_operator")throw new Error("Forbidden");
  if(!input.actor.actorId)throw new Error("Invalid trust operator identity");
  const f=input.filter??{};
  if(f.status&&!statuses.includes(f.status))throw new Error("Invalid incident status filter");
  if(f.severity&&!severities.includes(f.severity))throw new Error("Invalid incident severity filter");
  if(f.category&&!categories.includes(f.category))throw new Error("Invalid incident category filter");
  const limit=f.limit??30;
  if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw new Error("Invalid incident page size");
  if(f.before&&(!Number.isFinite(Date.parse(f.before.createdAt))||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(f.before.id)))throw new Error("Invalid incident cursor");
  const client=await input.pool.connect();
  try{
    const result=await client.query<IncidentRow>("select i.* from public.mission_incidents i where ($1::text is null or i.status=$1) and ($2::text is null or i.severity=$2) and ($3::text is null or i.category=$3) and ($4::timestamptz is null or (i.created_at,i.id)<($4,$5::uuid)) order by i.created_at desc,i.id desc limit $6",
      [f.status??null,f.severity??null,f.category??null,f.before?.createdAt??null,f.before?.id??null,limit+1]);
    const hasMore=result.rows.length>limit;
    const items=result.rows.slice(0,limit).map(mapIncident);
    const last=items.at(-1);
    return {items,nextCursor:hasMore&&last?{createdAt:last.createdAt,id:last.id}:null};
  }finally{client.release();}
}

export async function getIncidentTimeline(input:{
  readonly pool:IncidentQueryPool;readonly actor:IncidentActor;readonly incidentId:string;readonly limit?:number;
}):Promise<readonly IncidentTimelineEntry[]|null>{
  const limit=input.limit??100;
  if(!input.actor.actorId||!input.incidentId||!Number.isSafeInteger(limit)||limit<1||limit>200)
    throw new Error("Invalid incident timeline request");
  const client=await input.pool.connect();
  try{
    const access=await client.query<{allowed:boolean}>("select ($2::text='trust_operator' or i.reporter_id=$1 or m.requester_id=$1 or exists(select 1 from public.mission_legs l where l.mission_id=i.mission_id and l.assigned_runner_id=$1 and (i.leg_id is null or l.id=i.leg_id))) as allowed from public.mission_incidents i join public.missions m on m.id=i.mission_id where i.id=$3",
      [input.actor.actorId,input.actor.role,input.incidentId]);
    if(!access.rows[0])return null;
    if(!access.rows[0].allowed)throw new Error("Forbidden");
    const events=await client.query<{sequence:number;actor_id:string;actor_role:string;event_type:string;payload:Record<string,unknown>;occurred_at:Date|string}>(
      "select sequence,actor_id,actor_role,event_type,payload,occurred_at from (select sequence,actor_id,actor_role,event_type,payload,occurred_at from public.mission_incident_events where incident_id=$1 order by sequence desc limit $2) recent order by sequence asc",[input.incidentId,limit]);
    return events.rows.map(event=>({sequence:Number(event.sequence),actorId:event.actor_id,actorRole:event.actor_role,
      eventType:event.event_type,payload:event.payload??{},occurredAt:iso(event.occurred_at)!}));
  }finally{client.release();}
}
