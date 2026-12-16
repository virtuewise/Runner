import type { DispatchLeg, DispatchOffer, DispatchRunner } from "./dispatch.ts";
import type { CustodyChallenge, CustodyEvidenceRecord, CustodyEvidenceType } from "./custody.ts";
import type { ExecutionRepository, ExecutionTransaction } from "./execution-persistence.ts";
import type { DispatchRepository } from "./dispatch.ts";
import type { CustodyRepository } from "./custody.ts";
import type { OutboxStore } from "./outbox-worker.ts";
import { validateHandoverGeofence } from "./handover-geofence.ts";

interface QueryResult<Row> { readonly rows: readonly Row[]; readonly rowCount: number | null; }
interface PgQueryable { query<Row = Record<string, unknown>>(sql: string, values?: unknown[]): Promise<QueryResult<Row>>; }
interface PgClient extends PgQueryable { release(): void; }
export interface ExecutionPgPool extends PgQueryable { connect(): Promise<PgClient>; }
interface LegRow {
  id:string; mission_id:string; leg_number:number; status:DispatchLeg["status"];
  origin_country:string; destination_country:string; required_capabilities:string[];
  required_vehicle_class:string|null; service_window_start:Date|string; service_window_end:Date|string; sequence_version:number;
}
interface RunnerRow {
  runner_id:string; identity_status:string; qualification_status:string; is_active:boolean;
  capabilities:string[]; jurisdictions:string[]; vehicle_class:string|null;
  available_from:Date|string; available_until:Date|string; active_leg_count:number; capacity:number;
}
interface OfferRow {
  id:string; leg_id:string; mission_id:string; runner_id:string; status:DispatchOffer["status"];
  expires_at:Date|string; created_at:Date|string; version:number; dispatcher_id:string|null; idempotency_key:string|null;
}
interface CustodyRow {
  challenge_id:string; mission_id:string; from_leg_id:string|null; to_leg_id:string|null;
  releasing_actor_id:string; receiving_actor_id:string; token_hash_hex:string; purpose:string;
  expires_at:Date|string; status:string; release_confirmed_at:Date|string|null;
  receive_confirmed_at:Date|string|null; version:number; invalidated_at:Date|string|null;
}
const iso=(value:Date|string)=>value instanceof Date?value.toISOString():new Date(value).toISOString();
function offerFromRow(row:OfferRow):DispatchOffer {
  return {id:row.id,legId:row.leg_id,missionId:row.mission_id,runnerId:row.runner_id,status:row.status,
    expiresAt:iso(row.expires_at),createdAt:iso(row.created_at),version:Number(row.version),
    ...(row.dispatcher_id?{dispatcherId:row.dispatcher_id}:{}),...(row.idempotency_key?{idempotencyKey:row.idempotency_key}:{})};
}
function custodyFromRow(row:CustodyRow):CustodyChallenge {
  return {id:row.challenge_id,missionId:row.mission_id,legId:row.from_leg_id??row.to_leg_id??"",
    releasingActorId:row.releasing_actor_id,receivingActorId:row.receiving_actor_id,
    ...(row.to_leg_id?{receivingLegId:row.to_leg_id}:{}),purpose:row.purpose as CustodyChallenge["purpose"],tokenHash:row.token_hash_hex,
    expiresAt:iso(row.expires_at),status:row.invalidated_at?"invalidated":
      row.status==="confirmed"?"confirmed":row.status==="expired"?"expired":row.status==="disputed"?"disputed":"pending",
    ...(row.release_confirmed_at?{releaseConfirmedAt:iso(row.release_confirmed_at)}:{}),
    ...(row.receive_confirmed_at?{receiveConfirmedAt:iso(row.receive_confirmed_at)}:{}),version:Number(row.version)};
}

class PostgresExecutionTransaction implements ExecutionTransaction {
  private readonly client:PgClient;
  private currentLeg:DispatchLeg|null=null;
  private currentNow:string="";
  constructor(client:PgClient){this.client=client;}

  async lockDispatchIdempotency(dispatcherId:string,key:string):Promise<void>{
    await this.client.query("select pg_advisory_xact_lock(hashtextextended($1,0))",[dispatcherId+":"+key]);
  }
  async findOfferByIdempotencyKey(dispatcherId:string,key:string):Promise<DispatchOffer|null>{
    const q=await this.client.query<OfferRow>(`select * from public.dispatch_offers where dispatcher_id=$1 and idempotency_key=$2`,[dispatcherId,key]);
    return q.rows[0]?offerFromRow(q.rows[0]):null;
  }
  async lockNextOpenLeg(input:{now:string;zone?:string}):Promise<DispatchLeg|null>{
    const q=await this.client.query<LegRow>(`select l.id,l.mission_id,l.leg_number,l.status,
      coalesce(l.origin->>'countryCode','') as origin_country,
      coalesce(l.destination->>'countryCode','') as destination_country,
      array(select jsonb_array_elements_text(coalesce(m.manifest->'requiredCapabilities','[]'::jsonb))) as required_capabilities,
      coalesce(m.manifest->>'requiredVehicleClass',null) as required_vehicle_class,
      l.service_window_start,l.service_window_end,l.sequence_version
      from public.mission_legs l join public.missions m on m.id=l.mission_id
      where l.status='open' and m.status in ('open','matching')
        and l.service_window_start <= $1::timestamptz
        and l.service_window_end >= $1::timestamptz
      order by l.service_window_start,l.leg_number,l.created_at
      limit 1 for share of m for update of l skip locked`,[input.now]);
    const row=q.rows[0]; if(!row)return null;
    const leg:DispatchLeg={id:row.id,missionId:row.mission_id,legNumber:Number(row.leg_number),status:row.status,
      originCountry:row.origin_country,destinationCountry:row.destination_country,
      requiredCapabilities:row.required_capabilities??[],...(row.required_vehicle_class?{requiredVehicleClass:row.required_vehicle_class}:{}),
      serviceWindowStart:iso(row.service_window_start),serviceWindowEnd:iso(row.service_window_end),version:Number(row.sequence_version)};
    this.currentLeg=leg; this.currentNow=input.now; return leg;
  }
  async lockDispatchLeg(legId:string,now:string):Promise<DispatchLeg|null>{
    const q=await this.client.query<LegRow>(`select l.id,l.mission_id,l.leg_number,l.status,
      coalesce(l.origin->>'countryCode','') as origin_country,
      coalesce(l.destination->>'countryCode','') as destination_country,
      array(select jsonb_array_elements_text(coalesce(m.manifest->'requiredCapabilities','[]'::jsonb))) as required_capabilities,
      coalesce(m.manifest->>'requiredVehicleClass',null) as required_vehicle_class,
      l.service_window_start,l.service_window_end,l.sequence_version
      from public.mission_legs l join public.missions m on m.id=l.mission_id
      where l.id=$1 and l.status='open' and m.status in ('open','matching')
        and l.service_window_start <= $2::timestamptz
        and l.service_window_end >= $2::timestamptz
      for share of m for update of l`,[legId,now]);
    const row=q.rows[0];if(!row)return null;
    const leg:DispatchLeg={id:row.id,missionId:row.mission_id,legNumber:Number(row.leg_number),status:row.status,
      originCountry:row.origin_country,destinationCountry:row.destination_country,
      requiredCapabilities:row.required_capabilities??[],...(row.required_vehicle_class?{requiredVehicleClass:row.required_vehicle_class}:{}),
      serviceWindowStart:iso(row.service_window_start),serviceWindowEnd:iso(row.service_window_end),version:Number(row.sequence_version)};
    this.currentLeg=leg;this.currentNow=now;return leg;
  }
  async findCandidates(leg:DispatchLeg,limit:number):Promise<readonly string[]>{
    const q=await this.client.query<{runner_id:string}>(`select rp.runner_id from public.runner_profiles rp
      where rp.identity_status='verified' and rp.qualification_status='qualified' and rp.is_active
      and rp.max_active_legs > ((select count(*) from public.mission_legs active
        where active.assigned_runner_id=rp.runner_id and active.status not in ('delivered','cancelled','failed')) +
        (select count(*) from public.dispatch_offers pending where pending.runner_id=rp.runner_id
          and pending.status='offered' and pending.expires_at>$1::timestamptz))
      and not exists(select 1 from public.dispatch_offers leg_offer where leg_offer.leg_id=$9
        and leg_offer.runner_id=rp.runner_id and leg_offer.status='offered'
        and leg_offer.expires_at>$1::timestamptz)
      and exists(select 1 from public.runner_availability_windows aw where aw.runner_id=rp.runner_id
        and aw.status='available' and aw.available_from <= $2 and aw.available_until >= $3)
      and not exists(select 1 from unnest($4::text[]) required(code)
        where not exists(select 1 from public.runner_capabilities rc where rc.runner_id=rp.runner_id
          and rc.capability_code=required.code and rc.status='verified' and (rc.valid_until is null or rc.valid_until>$1::timestamptz)))
      and exists(select 1 from public.runner_jurisdictions rj where rj.runner_id=rp.runner_id
        and rj.country_code=$5 and rj.status='approved')
      and exists(select 1 from public.runner_jurisdictions rj where rj.runner_id=rp.runner_id
        and rj.country_code=$6 and rj.status='approved')
      and ($7::text is null or rp.vehicle_class=$7)
      order by ((select count(*) from public.mission_legs active where active.assigned_runner_id=rp.runner_id
        and active.status not in ('delivered','cancelled','failed')) +
        (select count(*) from public.dispatch_offers pending where pending.runner_id=rp.runner_id
          and pending.status='offered' and pending.expires_at>$1::timestamptz)),
        coalesce((select max(recent.created_at) from public.dispatch_offers recent
          where recent.runner_id=rp.runner_id and recent.created_at>$1::timestamptz-interval '24 hours'),
          '-infinity'::timestamptz),rp.runner_id
      limit $8`,[this.currentNow,leg.serviceWindowStart,leg.serviceWindowEnd,leg.requiredCapabilities,
        leg.originCountry,leg.destinationCountry,leg.requiredVehicleClass??null,limit,leg.id]);
    return q.rows.map(x=>x.runner_id);
  }
  async loadRunner(runnerId:string):Promise<DispatchRunner|null>{
    if(!this.currentLeg)return null;
    await this.client.query("select runner_id from public.runner_profiles where runner_id=$1 for update",[runnerId]);
    const q=await this.client.query<RunnerRow>(`select rp.runner_id,rp.identity_status,rp.qualification_status,rp.is_active,
      rp.vehicle_class,rp.max_active_legs as capacity,
      coalesce((select array_agg(rc.capability_code) from public.runner_capabilities rc where rc.runner_id=rp.runner_id
        and rc.status='verified' and (rc.valid_until is null or rc.valid_until>$4::timestamptz)),'{}') as capabilities,
      coalesce((select array_agg(rj.country_code) from public.runner_jurisdictions rj where rj.runner_id=rp.runner_id
        and rj.status='approved'),'{}') as jurisdictions,
      aw.available_from,aw.available_until,
      (select count(*) from public.mission_legs active where active.assigned_runner_id=rp.runner_id
        and active.status not in ('delivered','cancelled','failed')) +
      (select count(*) from public.dispatch_offers pending where pending.runner_id=rp.runner_id and pending.status='offered'
        and pending.expires_at>$4::timestamptz) as active_leg_count
      from public.runner_profiles rp join public.runner_availability_windows aw on aw.runner_id=rp.runner_id
      where rp.runner_id=$1 and aw.status='available' and aw.available_from <= $2 and aw.available_until >= $3
      order by aw.available_from limit 1 for update of rp`,[runnerId,this.currentLeg.serviceWindowStart,this.currentLeg.serviceWindowEnd,this.currentNow]);
    const row=q.rows[0];if(!row)return null;
    return {runnerId:row.runner_id,identityVerified:row.identity_status==="verified",qualified:row.qualification_status==="qualified",
      active:row.is_active,capabilities:row.capabilities??[],approvedJurisdictions:row.jurisdictions??[],
      ...(row.vehicle_class?{vehicleClass:row.vehicle_class}:{}),availableFrom:iso(row.available_from),
      availableUntil:iso(row.available_until),activeLegCount:Number(row.active_leg_count),capacity:Number(row.capacity)};
  }
  async createOffer(offer:DispatchOffer):Promise<void>{
    await this.client.query(`insert into public.dispatch_offers
      (id,mission_id,leg_id,runner_id,status,expires_at,created_at,version,dispatcher_id,idempotency_key)
      values($1,$2,$3,$4,'offered',$5,$6,$7,$8,$9)`,
      [offer.id,offer.missionId,offer.legId,offer.runnerId,offer.expiresAt,offer.createdAt,offer.version,
        offer.dispatcherId,offer.idempotencyKey]);
  }
  async appendEvent(input:{missionId:string;legId:string;type:"dispatch.offer_created"|"dispatch.offer_rejected";
    actorId:string;actorRole?:"dispatcher"|"trust_operator";reason:string;occurredAt:string;idempotencyKey:string}):Promise<void>{
    await this.insertMissionEvent({missionId:input.missionId,actorId:input.actorId,actorRole:input.actorRole??"dispatcher",
      type:input.type,occurredAt:input.occurredAt,idempotencyKey:input.idempotencyKey,
      metadata:{legId:input.legId,reason:input.reason}});
  }
  async enqueueOutbox(input:{eventId:string;aggregateId:string;eventType:string;payload:Readonly<Record<string,string>>}):Promise<void>{
    await this.client.query(`insert into public.transactional_outbox(id,aggregate_id,event_type,payload)
      values($1,$2,$3,$4::jsonb)`,[input.eventId,input.aggregateId,input.eventType,JSON.stringify(input.payload)]);
  }
  async loadOfferForUpdate(id:string):Promise<DispatchOffer|null>{
    const q=await this.client.query<OfferRow>(`select * from public.dispatch_offers where id=$1 for update`,[id]);
    return q.rows[0]?offerFromRow(q.rows[0]):null;
  }
  async acceptOffer(input:{offerId:string;runnerId:string;now:string;expectedVersion:number}):Promise<boolean>{
    const lockedLeg=await this.client.query<{id:string}>(`select l.id from public.dispatch_offers o
      join public.mission_legs l on l.id=o.leg_id
      join public.missions m on m.id=l.mission_id
      where o.id=$1 and o.runner_id=$2
      for share of m for update of l`,[input.offerId,input.runnerId]);
    if(!lockedLeg.rows.length)return false;
    await this.client.query("select runner_id from public.runner_profiles where runner_id=$1 for update",[input.runnerId]);
    const eligible=await this.client.query<{runner_id:string}>(`select rp.runner_id from public.runner_profiles rp
      join public.dispatch_offers o on o.runner_id=rp.runner_id
      join public.mission_legs l on l.id=o.leg_id
      join public.missions m on m.id=l.mission_id
      where o.id=$1 and o.runner_id=$2 and o.status='offered' and o.expires_at>$3
        and m.status in ('open','matching') and l.status='open'
        and l.service_window_start<=$3 and l.service_window_end>=$3
        and rp.identity_status='verified' and rp.qualification_status='qualified' and rp.is_active
        and rp.max_active_legs > (select count(*) from public.mission_legs active
          where active.assigned_runner_id=rp.runner_id and active.status not in ('delivered','cancelled','failed'))
        and (m.manifest->>'requiredVehicleClass' is null or m.manifest->>'requiredVehicleClass'=rp.vehicle_class)
        and not exists(select 1 from jsonb_array_elements_text(coalesce(m.manifest->'requiredCapabilities','[]'::jsonb)) required(code)
          where not exists(select 1 from public.runner_capabilities rc where rc.runner_id=rp.runner_id
            and rc.capability_code=required.code and rc.status='verified'
            and (rc.valid_until is null or rc.valid_until>$3::timestamptz)))
        and exists(select 1 from public.runner_jurisdictions rj where rj.runner_id=rp.runner_id
          and rj.country_code=l.origin->>'countryCode' and rj.status='approved')
        and exists(select 1 from public.runner_jurisdictions rj where rj.runner_id=rp.runner_id
          and rj.country_code=l.destination->>'countryCode' and rj.status='approved')
        and exists(select 1 from public.runner_availability_windows aw where aw.runner_id=rp.runner_id
          and aw.status='available' and aw.available_from<=l.service_window_start
          and aw.available_until>=l.service_window_end)
      `,[input.offerId,input.runnerId,input.now]);
    if(!eligible.rows.length)return false;
    const assigned=await this.client.query<{id:string}>(`update public.mission_legs l set status='assigned',
      assigned_runner_id=$1,sequence_version=sequence_version+1,updated_at=$2
      from public.dispatch_offers o where o.id=$3 and o.leg_id=l.id and l.status='open'
      returning l.id`,[input.runnerId,input.now,input.offerId]);
    if(!assigned.rows.length)return false;
    const accepted=await this.client.query(`update public.dispatch_offers set status='accepted',responded_at=$1,version=version+1
      where id=$2 and runner_id=$3 and status='offered' and expires_at>$1 and version=$4 returning id`,
      [input.now,input.offerId,input.runnerId,input.expectedVersion]);
    if(accepted.rows.length!==1)throw new Error("Offer acceptance lost its locked version; transaction must roll back");
    return true;
  }
  async declineOffer(input:{offerId:string;runnerId:string;now:string;expectedVersion:number}):Promise<boolean>{
    const q=await this.client.query(`update public.dispatch_offers set status='declined',responded_at=$1,version=version+1
      where id=$2 and runner_id=$3 and status='offered' and expires_at>$1 and version=$4 returning id`,
      [input.now,input.offerId,input.runnerId,input.expectedVersion]);return q.rows.length===1;
  }
  async expireOffers(now:string,limit:number):Promise<readonly DispatchOffer[]>{
    const q=await this.client.query<OfferRow>(`with expired as (
      select id from public.dispatch_offers where status='offered' and expires_at<=$1
      order by expires_at for update skip locked limit $2
    ) update public.dispatch_offers o set status='expired',responded_at=$1,version=version+1
      from expired where o.id=expired.id returning o.*`,[now,limit]);
    return q.rows.map(offerFromRow);
  }
  async invalidateOffersForLeg(input:{legId:string;now:string;reason:string;actorId:string;actorRole:"dispatcher"|"trust_operator"}):Promise<number>{
    const pending=await this.client.query<OfferRow>(`select * from public.dispatch_offers
      where leg_id=$1 and status in ('offered','accepted') for update`,[input.legId]);
    await this.client.query(`update public.dispatch_offers set status='revoked',responded_at=$2,version=version+1
      where leg_id=$1 and status in ('offered','accepted')`,[input.legId,input.now]);
    await this.client.query(`update public.mission_legs set assigned_runner_id=null,status='open',
      sequence_version=sequence_version+1,updated_at=$2 where id=$1 and status='assigned'`,[input.legId,input.now]);
    for(const row of pending.rows) await this.recordOfferEvent({offer:{...offerFromRow(row),status:"revoked",
      version:Number(row.version)+1},actorId:input.actorId,actorRole:input.actorRole,eventType:"dispatch.offer_revoked",
      reason:input.reason,occurredAt:input.now,idempotencyKey:"revoke:"+row.id});
    return pending.rows.length;
  }
  async invalidateCustodyForLeg(input:{legId:string;now:string;actorId:string;actorRole:"dispatcher"|"trust_operator"}):Promise<number>{
    const pending=await this.client.query<{challenge_id:string;mission_id:string}>(`select challenge_id,mission_id
      from public.custody_handovers where (from_leg_id=$1 or to_leg_id=$1)
        and status='initiated' and invalidated_at is null for update`,[input.legId]);
    await this.client.query(`update public.custody_handovers set status='rejected',invalidated_at=$2,version=version+1
      where (from_leg_id=$1 or to_leg_id=$1) and status='initiated' and invalidated_at is null`,[input.legId,input.now]);
    for(const row of pending.rows) await this.insertMissionEvent({missionId:row.mission_id,actorId:input.actorId,
      actorRole:input.actorRole,type:"custody.challenge_invalidated",occurredAt:input.now,
      idempotencyKey:"invalidate:"+row.challenge_id,metadata:{challengeId:row.challenge_id,legId:input.legId}});
    return pending.rows.length;
  }
  async hasReassignmentEvent(input:{legId:string;actorId:string;idempotencyKey:string}):Promise<boolean>{
    const q=await this.client.query<{exists:boolean}>(`select exists(
      select 1 from public.mission_events e join public.mission_legs l on l.mission_id=e.mission_id
      where l.id=$1 and e.actor_id=$2 and e.idempotency_key=$3 and e.event_type='dispatch.leg_reassigned'
    ) as exists`,[input.legId,input.actorId,input.idempotencyKey]);
    return q.rows[0]?.exists===true;
  }
  async appendReassignmentEvent(input:{legId:string;actorId:string;actorRole:"dispatcher"|"trust_operator";
    reason:string;occurredAt:string;idempotencyKey:string}):Promise<void>{
    const leg=await this.client.query<{mission_id:string}>(`select mission_id from public.mission_legs where id=$1`,[input.legId]);
    if(!leg.rows[0])throw new Error("Cannot audit reassignment for missing leg");
    await this.insertMissionEvent({missionId:leg.rows[0].mission_id,actorId:input.actorId,actorRole:input.actorRole,
      type:"dispatch.leg_reassigned",occurredAt:input.occurredAt,idempotencyKey:input.idempotencyKey,
      metadata:{legId:input.legId,reason:input.reason}});
  }
  async recordOfferEvent(input:{offer:DispatchOffer;actorId:string;actorRole:"runner"|"dispatcher"|"trust_operator"|"system";
    eventType:string;reason:string;occurredAt:string;idempotencyKey:string}):Promise<void>{
    await this.insertMissionEvent({missionId:input.offer.missionId,actorId:input.actorId,actorRole:input.actorRole,
      type:input.eventType,occurredAt:input.occurredAt,idempotencyKey:input.idempotencyKey,
      metadata:{legId:input.offer.legId,offerId:input.offer.id,runnerId:input.offer.runnerId,reason:input.reason}});
    await this.client.query(`insert into public.transactional_outbox(id,aggregate_id,event_type,payload)
      values(gen_random_uuid(),$1,$2,$3::jsonb) on conflict(aggregate_id,event_type) do nothing`,
      [input.offer.id,input.eventType,JSON.stringify({offerId:input.offer.id,legId:input.offer.legId,runnerId:input.offer.runnerId})]);
  }
  private async insertMissionEvent(input:{missionId:string;actorId:string;actorRole:string;type:string;occurredAt:string;
    idempotencyKey:string;metadata:Record<string,string>}):Promise<void>{
    await this.client.query("select id from public.missions where id=$1 for update",[input.missionId]);
    await this.client.query(`insert into public.mission_events(event_id,mission_id,sequence,actor_id,actor_role,event_type,
      idempotency_key,from_status,to_status,payload,occurred_at)
      select gen_random_uuid(),m.id,(select coalesce(max(e.sequence),0)+1 from public.mission_events e where e.mission_id=m.id),
        $2,$3,$4,$5,m.status,m.status,$6::jsonb,$7 from public.missions m where m.id=$1
      on conflict(mission_id,actor_id,idempotency_key) do nothing`,
      [input.missionId,input.actorId,input.actorRole,input.type,input.idempotencyKey,JSON.stringify(input.metadata),input.occurredAt]);
  }

  async createChallenge(challenge:CustodyChallenge):Promise<void>{
    const legIds=[challenge.legId,...(challenge.receivingLegId?[challenge.receivingLegId]:[])];
    await this.client.query("select id from public.mission_legs where id=any($1::uuid[]) order by id for update",[legIds]);
    const validation=await this.client.query<{requester_id:string;from_runner_id:string|null;from_status:string;
      to_runner_id:string|null;to_status:string|null}>(`select m.requester_id,l.assigned_runner_id as from_runner_id,l.status as from_status,
        tl.assigned_runner_id as to_runner_id,tl.status as to_status
      from public.mission_legs l join public.missions m on m.id=l.mission_id
      left join public.mission_legs tl on tl.id=$3 and tl.mission_id=m.id
      where l.id=$2 and m.id=$1`,[challenge.missionId,challenge.legId,challenge.receivingLegId??null]);
    const row=validation.rows[0];
    if(!row)throw new Error("Custody challenge mission/leg relationship is invalid");
    const active=["assigned","runner_en_route","at_pickup","in_custody","en_route_to_handover","handover_pending"];
    if(!active.includes(row.from_status))throw new Error("Releasing leg is not in a custody-capable state");
    if(challenge.purpose==="pickup" &&
      !(row.requester_id===challenge.releasingActorId && row.from_runner_id===challenge.receivingActorId))
      throw new Error("Pickup custody parties do not match requester and assigned Runner");
    if(challenge.purpose==="final_delivery" &&
      !(row.from_runner_id===challenge.releasingActorId && row.requester_id===challenge.receivingActorId))
      throw new Error("Final delivery custody parties do not match assigned Runner and requester");
    if(challenge.purpose==="relay_handover" &&
      !(challenge.receivingLegId && row.from_runner_id===challenge.releasingActorId &&
        row.to_runner_id===challenge.receivingActorId && row.to_status && active.includes(row.to_status)))
      throw new Error("Relay custody parties must be the assigned Runners on both legs");
    await this.client.query(`insert into public.custody_handovers
      (id,mission_id,from_leg_id,to_leg_id,releasing_actor_id,receiving_actor_id,token_hash,evidence_type,status,
       challenge_id,purpose,expires_at,version,evidence_metadata)
      values($1,$2,$3,$4,$5,$6,decode($7,'hex'),'dual_confirmation','initiated',$1,$8,$9,$10,'{}'::jsonb)`,
      [challenge.id,challenge.missionId,challenge.legId,challenge.receivingLegId??null,
        challenge.releasingActorId,challenge.receivingActorId,challenge.tokenHash,challenge.purpose,
        challenge.expiresAt,challenge.version]);
  }

  async appendEvidence(evidence:CustodyEvidenceRecord):Promise<"created"|"replayed"|"not_found"|"forbidden"|"not_active"|"conflict">{
    const challenge=await this.client.query<{mission_id:string;from_leg_id:string|null;to_leg_id:string|null;
      releasing_actor_id:string;receiving_actor_id:string;status:string;expires_at:Date|string;
      created_at:Date|string;invalidated_at:Date|string|null}>(
      "select mission_id,from_leg_id,to_leg_id,releasing_actor_id,receiving_actor_id,status,expires_at,created_at,invalidated_at from public.custody_handovers where challenge_id=$1 for update",
      [evidence.challengeId]);
    const row=challenge.rows[0];
    if(!row)return "not_found";
    if(evidence.actorId!==row.releasing_actor_id && evidence.actorId!==row.receiving_actor_id)return "forbidden";
    if(row.mission_id!==evidence.missionId ||
      (row.from_leg_id!==evidence.legId && row.to_leg_id!==evidence.legId))return "conflict";
    if((row.status!=="initiated" && row.status!=="confirmed") || row.invalidated_at!==null ||
      (row.status==="initiated" && Date.parse(evidence.createdAt)>=Date.parse(iso(row.expires_at))) ||
      Date.parse(evidence.capturedAt)>Date.parse(iso(row.expires_at)) ||
      Date.parse(evidence.capturedAt)<Date.parse(iso(row.created_at))-5*60_000)return "not_active";
    const existing=await this.client.query<{id:string;storage_ref:string;digest:string;content_type:string;
      byte_size:number;captured_at:Date|string;evidence_type:CustodyEvidenceType;mission_id:string;leg_id:string}>(
      "select id,storage_ref,encode(content_sha256,'hex') as digest,content_type,byte_size,captured_at,evidence_type,mission_id,leg_id from public.custody_evidence_records where challenge_id=$1 and actor_id=$2 and idempotency_key=$3 for update",
      [evidence.challengeId,evidence.actorId,evidence.idempotencyKey]);
    if(existing.rows[0]){
      const prior=existing.rows[0];
      const same=prior.id===evidence.id && prior.storage_ref===evidence.storageRef &&
        prior.digest===evidence.contentSha256 && prior.content_type===evidence.contentType &&
        Number(prior.byte_size)===evidence.byteSize && iso(prior.captured_at)===iso(evidence.capturedAt) &&
        prior.evidence_type===evidence.evidenceType && prior.mission_id===evidence.missionId &&
        prior.leg_id===evidence.legId;
      return same?"replayed":"conflict";
    }
    const duplicateRef=await this.client.query<{id:string}>(
      "select id from public.custody_evidence_records where storage_ref=$1",[evidence.storageRef]);
    if(duplicateRef.rows.length)return "conflict";
    const inserted=await this.client.query<{id:string}>("insert into public.custody_evidence_records (id,challenge_id,mission_id,leg_id,actor_id,evidence_type,storage_ref,content_sha256,content_type,byte_size,captured_at,created_at,idempotency_key) values($1,$2,$3,$4,$5,$6,$7,decode($8,'hex'),$9,$10,$11,$12,$13) on conflict do nothing returning id",
      [evidence.id,evidence.challengeId,evidence.missionId,evidence.legId,evidence.actorId,
        evidence.evidenceType,evidence.storageRef,evidence.contentSha256,evidence.contentType,
        evidence.byteSize,evidence.capturedAt,evidence.createdAt,evidence.idempotencyKey]);
    return inserted.rows.length===1?"created":"conflict";
  }
  async loadChallengeForUpdate(id:string):Promise<CustodyChallenge|null>{
    const refs=await this.client.query<{from_leg_id:string|null;to_leg_id:string|null}>(
      "select from_leg_id,to_leg_id from public.custody_handovers where challenge_id=$1",[id]);
    const reference=refs.rows[0];
    if(!reference)return null;
    const legIds=[reference.from_leg_id,reference.to_leg_id].filter((value):value is string=>value!==null).sort();
    if(legIds.length)await this.client.query(
      "select id from public.mission_legs where id=any($1::uuid[]) order by id for update",[legIds]);
    const q=await this.client.query<CustodyRow>(`select challenge_id,mission_id,from_leg_id,to_leg_id,releasing_actor_id,
      receiving_actor_id,encode(token_hash,'hex') as token_hash_hex,purpose,expires_at,status,release_confirmed_at,
      receive_confirmed_at,version,invalidated_at from public.custody_handovers where challenge_id=$1 for update`,[id]);
    return q.rows[0]?custodyFromRow(q.rows[0]):null;
  }
  async saveChallenge(challenge:CustodyChallenge,expectedVersion:number):Promise<boolean>{
    const q=await this.client.query(`update public.custody_handovers set status=$1,release_confirmed_at=$2,
      receive_confirmed_at=$3,version=$4,invalidated_at=$5
      where challenge_id=$6 and version=$7 and status='initiated' and invalidated_at is null`,
      [challenge.status==="confirmed"?"confirmed":challenge.status==="expired"?"expired":
        challenge.status==="disputed"?"disputed":challenge.status==="invalidated"?"rejected":"initiated",
        challenge.releaseConfirmedAt??null,challenge.receiveConfirmedAt??null,challenge.version,
        challenge.status==="invalidated"?new Date().toISOString():null,challenge.id,expectedVersion]);
    return q.rowCount===1;
  }
  private async assertHandoverGps(challenge:CustodyChallenge,runnerId:string,waypoint:"pickup"|"destination",now:string):Promise<void>{
    const q=await this.client.query<{
      target_latitude:string|null;target_longitude:string|null;location_sharing_enabled:boolean|null;
      location_latitude:number|null;location_longitude:number|null;location_accuracy_metres:number|null;
      location_captured_at:Date|string|null;location_expires_at:Date|string|null;
    }>(`select l.${waypoint==="pickup"?"origin":"destination"}->>'latitude' as target_latitude,
      l.${waypoint==="pickup"?"origin":"destination"}->>'longitude' as target_longitude,
      consent.enabled as location_sharing_enabled,s.latitude as location_latitude,
      s.longitude as location_longitude,s.accuracy_metres as location_accuracy_metres,
      s.captured_at as location_captured_at,s.expires_at as location_expires_at
      from public.mission_legs l
      join public.runner_location_sharing consent on consent.runner_id=$2
        and consent.purpose='active_mission' and consent.enabled=true
      join public.runner_location_snapshots s on s.runner_id=$2
      where l.id=$1 and l.mission_id=$3
      for share of consent,s`,[challenge.legId,runnerId,challenge.missionId]);
    const row=q.rows[0];
    const capturedAt=row?.location_captured_at===null||row?.location_captured_at===undefined?null:iso(row.location_captured_at);
    const expiresAt=row?.location_expires_at===null||row?.location_expires_at===undefined?null:iso(row.location_expires_at);
    if(!row||row.target_latitude===null||row.target_longitude===null||
      capturedAt===null||expiresAt===null||row.location_latitude===null||
      row.location_longitude===null||row.location_accuracy_metres===null||
      !validateHandoverGeofence({
        targetLatitude:Number(row.target_latitude),targetLongitude:Number(row.target_longitude),
        runnerLatitude:row.location_latitude,runnerLongitude:row.location_longitude,
        accuracyMetres:row.location_accuracy_metres,capturedAt,expiresAt,now,
        locationConsented:row.location_sharing_enabled===true,
      }).ok)throw new Error("CUSTODY_GPS_PROOF_REQUIRED");
  }
  async completeHandover(challenge:CustodyChallenge,occurredAt:string,actorId:string):Promise<void>{
    if(challenge.status!=="confirmed"||!Number.isFinite(Date.parse(occurredAt)))
      throw new Error("CUSTODY_HANDOVER_NOT_CONFIRMED");
    const actorRole=challenge.purpose==="pickup"
      ?actorId===challenge.releasingActorId?"requester":"runner"
      :challenge.purpose==="final_delivery"
        ?actorId===challenge.releasingActorId?"runner":"requester"
        :"runner";
    if(actorId!==challenge.releasingActorId&&actorId!==challenge.receivingActorId)
      throw new Error("CUSTODY_HANDOVER_ACTOR_MISMATCH");
    const legStatuses="'assigned','runner_en_route','at_pickup','in_custody','en_route_to_handover','handover_pending'";
    if(challenge.purpose==="pickup"){
      await this.assertHandoverGps(challenge,challenge.receivingActorId,"pickup",occurredAt);
      const updated=await this.client.query(`update public.mission_legs set status='in_custody',
        sequence_version=sequence_version+1,updated_at=$3
        where id=$1 and mission_id=$2 and assigned_runner_id=$4
          and status in ('assigned','runner_en_route','at_pickup') returning id`,
        [challenge.legId,challenge.missionId,occurredAt,challenge.receivingActorId]);
      if(updated.rowCount!==1)throw new Error("CUSTODY_PICKUP_LEG_TRANSITION_CONFLICT");
      await this.transitionMissionStatus(challenge.missionId,"in_custody",occurredAt,challenge.id,actorId,actorRole);
      return;
    }
    if(challenge.purpose==="relay_handover"){
      if(!challenge.receivingLegId)throw new Error("CUSTODY_RELAY_RECEIVING_LEG_REQUIRED");
      const released=await this.client.query(`update public.mission_legs set status='delivered',
        sequence_version=sequence_version+1,updated_at=$3
        where id=$1 and mission_id=$2 and assigned_runner_id=$4
          and status in ('in_custody','en_route_to_handover','handover_pending') returning id`,
        [challenge.legId,challenge.missionId,occurredAt,challenge.releasingActorId]);
      if(released.rowCount!==1)throw new Error("CUSTODY_RELAY_RELEASE_LEG_TRANSITION_CONFLICT");
      const received=await this.client.query(`update public.mission_legs set status='in_custody',
        sequence_version=sequence_version+1,updated_at=$3
        where id=$1 and mission_id=$2 and assigned_runner_id=$4
          and status in ('assigned','runner_en_route','at_pickup') returning id`,
        [challenge.receivingLegId,challenge.missionId,occurredAt,challenge.receivingActorId]);
      if(received.rowCount!==1)throw new Error("CUSTODY_RELAY_RECEIVING_LEG_TRANSITION_CONFLICT");
      await this.transitionMissionStatus(challenge.missionId,"in_custody",occurredAt,challenge.id,actorId,actorRole);
      return;
    }
    await this.assertHandoverGps(challenge,challenge.releasingActorId,"destination",occurredAt);
    const delivered=await this.client.query(`update public.mission_legs set status='delivered',
      sequence_version=sequence_version+1,updated_at=$3
      where id=$1 and mission_id=$2 and assigned_runner_id=$4 and status in (${legStatuses}) returning id`,
      [challenge.legId,challenge.missionId,occurredAt,challenge.releasingActorId]);
    if(delivered.rowCount!==1)throw new Error("CUSTODY_FINAL_DELIVERY_LEG_TRANSITION_CONFLICT");
    const remaining=await this.client.query<{pending:boolean}>(`select exists(
      select 1 from public.mission_legs where mission_id=$1 and status<>'delivered'
    ) as pending`,[challenge.missionId]);
    if(remaining.rows[0]?.pending===false)
      await this.transitionMissionStatus(challenge.missionId,"delivered",occurredAt,challenge.id,actorId,actorRole);
  }
  private async transitionMissionStatus(missionId:string,status:string,occurredAt:string,challengeId:string,
    actorId:string,actorRole:"requester"|"runner"):Promise<void>{
    const current=await this.client.query<{status:string}>(
      "select status from public.missions where id=$1 for update",[missionId]);
    const previous=current.rows[0]?.status;
    if(!previous)throw new Error("CUSTODY_MISSION_NOT_FOUND");
    if(previous===status)return;
    const allowed=status==="in_custody"
      ?new Set(["open","matching","assigned","runner_en_route","at_pickup","in_custody","en_route_to_destination"])
      :new Set(["open","matching","assigned","runner_en_route","at_pickup","in_custody","en_route_to_destination"]);
    if(!allowed.has(previous))throw new Error("CUSTODY_MISSION_STATUS_TRANSITION_CONFLICT");
    const updated=await this.client.query(
      "update public.missions set status=$2,version=version+1,updated_at=$3 where id=$1 and status=$4 returning id",
      [missionId,status,occurredAt,previous]);
    if(updated.rowCount!==1)throw new Error("CUSTODY_MISSION_STATUS_VERSION_CONFLICT");
    const payload=JSON.stringify({missionId,challengeId,fromStatus:previous,toStatus:status});
    await this.client.query(`with inserted as (
      insert into public.mission_events(event_id,mission_id,sequence,actor_id,actor_role,event_type,
        idempotency_key,from_status,to_status,payload,occurred_at)
      values(gen_random_uuid(),$1,(select coalesce(max(sequence),0)+1 from public.mission_events where mission_id=$1),
        $3,$4,'mission.status_changed',$2,$5,$6,$7::jsonb,$8)
      returning event_id
    )
    insert into public.transactional_outbox(id,aggregate_id,event_type,payload)
    select gen_random_uuid(),event_id,'mission.status_changed',$7::jsonb from inserted
    on conflict(aggregate_id,event_type) do nothing`,
      [missionId,"custody.lifecycle:"+challengeId,actorId,actorRole,previous,status,payload,occurredAt]);
  }
  async expireChallenges(now:string,limit:number):Promise<readonly CustodyChallenge[]>{
    const q=await this.client.query<CustodyRow>(`with expired as (
      select challenge_id from public.custody_handovers where status='initiated'
        and invalidated_at is null and expires_at<=$1
      order by expires_at limit $2 for update skip locked
    ) update public.custody_handovers h set status='expired',version=version+1
      from expired where h.challenge_id=expired.challenge_id
      returning h.challenge_id,h.mission_id,h.from_leg_id,h.to_leg_id,h.releasing_actor_id,h.receiving_actor_id,
        encode(h.token_hash,'hex') as token_hash_hex,h.purpose,h.expires_at,h.status,h.release_confirmed_at,
        h.receive_confirmed_at,h.version,h.invalidated_at`,[now,limit]);
    return q.rows.map(custodyFromRow);
  }
  async appendCustodyEvent(input:{challengeId:string;missionId:string;legId:string;actorId:string;
    type:"custody.challenge_issued"|"custody.evidence_attached"|"custody.release_confirmed"|"custody.receive_confirmed"|"custody.handover_confirmed"|"custody.challenge_invalidated"|"custody.challenge_expired";
    occurredAt:string;evidenceId?:string;evidenceType?:CustodyEvidenceType}):Promise<void>{
    const role=await this.client.query<{actor_role:"requester"|"runner"|"system"}>(`select case
      when m.requester_id=$2 then 'requester'
      when exists(select 1 from public.runner_profiles rp where rp.runner_id=$2) then 'runner'
      else 'system' end as actor_role from public.missions m where m.id=$1`,[input.missionId,input.actorId]);
    await this.insertMissionEvent({missionId:input.missionId,actorId:input.actorId,
      actorRole:role.rows[0]?.actor_role??"system",type:input.type,occurredAt:input.occurredAt,
      idempotencyKey:input.type+":"+input.challengeId+(input.evidenceId?":"+input.evidenceId:""),
      metadata:{challengeId:input.challengeId,legId:input.legId,
        ...(input.evidenceId?{evidenceId:input.evidenceId}:{}),
        ...(input.evidenceType?{evidenceType:input.evidenceType}:{})}});
    if(input.type==="custody.challenge_issued"){
      // Supabase push trigger resolves recipients; local runtimes simply store the message.
      await this.client.query(`insert into public.transactional_outbox(id,aggregate_id,event_type,payload)
        values(gen_random_uuid(),$1,'custody.challenge_issued',$2::jsonb)
        on conflict(aggregate_id,event_type) do nothing`,
        [input.challengeId,JSON.stringify({missionId:input.missionId,challengeId:input.challengeId,legId:input.legId})]);
    }
  }
}


export function createPostgresExecutionRepository(pool:ExecutionPgPool):ExecutionRepository{
  return {async transaction<T>(work:(tx:ExecutionTransaction)=>Promise<T>):Promise<T>{
    const client=await pool.connect();
    try{
      await client.query("begin");
      const result=await work(new PostgresExecutionTransaction(client));
      await client.query("commit");
      return result;
    }catch(error){
      try{await client.query("rollback");}catch{/* preserve original error */}
      throw error;
    }finally{client.release();}
  }};
}

export function createPostgresOutboxStore(pool:ExecutionPgPool):OutboxStore{
  return {
    async claimBatch(input){
      const client=await pool.connect();
      try{
        await client.query("begin");
        const q=await client.query<{id:string;aggregate_id:string;event_type:string;payload:Record<string,unknown>;attempts:number;lease_token:string}>(
          `with claimed as (
            select id from public.transactional_outbox
            where published_at is null and dead_lettered_at is null and available_at<=$1
              and (lease_until is null or lease_until<=$1)
            order by available_at,created_at limit $2 for update skip locked
          ) update public.transactional_outbox o
            set lease_until=$1::timestamptz+($3::text||' seconds')::interval,lease_token=gen_random_uuid(),attempts=o.attempts+1
            from claimed where o.id=claimed.id
            returning o.id,o.aggregate_id,o.event_type,o.payload,o.attempts,o.lease_token`,
          [input.now,input.limit,input.leaseSeconds]);
        await client.query("commit");
        return q.rows.map(row=>({id:row.id,aggregateId:row.aggregate_id,eventType:row.event_type,
          payload:row.payload,attempts:Number(row.attempts),leaseToken:row.lease_token}));
      }catch(error){
        try{await client.query("rollback");}catch{/* preserve original error */}
        throw error;
      }finally{client.release();}
    },
    async markPublished(input){
      const q=await pool.query(`update public.transactional_outbox set published_at=$3,lease_until=null,lease_token=null
        where id=$1 and lease_token=$2::uuid and published_at is null and dead_lettered_at is null returning id`,
        [input.id,input.leaseToken,input.publishedAt]);
      return q.rows.length === 1;
    },
    async scheduleRetry(input){
      const q=await pool.query(`update public.transactional_outbox set available_at=$3,last_error_code=$4,
        lease_until=null,lease_token=null
        where id=$1 and lease_token=$2::uuid and published_at is null and dead_lettered_at is null returning id`,
        [input.id,input.leaseToken,input.availableAt,input.errorCode]);
      return q.rows.length === 1;
    },
    async moveToDeadLetter(input){
      const q=await pool.query(`update public.transactional_outbox set dead_lettered_at=$3,last_error_code=$4,
        lease_until=null,lease_token=null
        where id=$1 and lease_token=$2::uuid and published_at is null and dead_lettered_at is null returning id`,
        [input.id,input.leaseToken,input.failedAt,input.errorCode]);
      return q.rows.length === 1;
    },
  };
}

export function createPostgresDispatchRepository(pool:ExecutionPgPool):DispatchRepository {
  const repository=createPostgresExecutionRepository(pool);
  return {transaction:<T>(work:(tx:import("./dispatch.ts").DispatchTransaction)=>Promise<T>) =>
    repository.transaction((tx)=>work(tx))};
}
export function createPostgresCustodyRepository(pool:ExecutionPgPool):CustodyRepository {
  const repository=createPostgresExecutionRepository(pool);
  return {transaction:<T>(work:(tx:import("./custody.ts").CustodyTransaction)=>Promise<T>) =>
    repository.transaction((tx)=>work(tx))};
}
