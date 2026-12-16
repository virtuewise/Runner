import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { createDispatchOffer, createDispatchOfferForLeg } from "../src/domain/mission/dispatch.ts";
import { acceptDispatchOffer, declineDispatchOffer, reassignDispatchLeg } from "../src/domain/mission/dispatch-lifecycle.ts";
import { issueCustodyChallenge, confirmCustody, expireCustodyChallenges, recordCustodyEvidence } from "../src/domain/mission/custody.ts";
import { productionCustodyCrypto } from "../src/domain/mission/production-custody-crypto.ts";
import { createPostgresExecutionRepository, createPostgresDispatchRepository, createPostgresCustodyRepository, createPostgresOutboxStore } from "../src/domain/mission/postgres-execution-repository.ts";
import { createPostgresOutboxOperationsStore } from "../src/domain/mission/postgres-outbox-operations.ts";
import { processOutboxBatch } from "../src/domain/mission/outbox-worker.ts";
import { ingestRunnerLocation, setRunnerLocationSharing, updateRunnerAvailability } from "../src/domain/mission/network-operations.ts";
import { createPostgresNetworkOperationsRepository } from "../src/domain/mission/postgres-network-operations.ts";
import { createPostgresRunnerLocationRetentionStore } from "../src/domain/mission/postgres-runner-location-retention.ts";
import { purgeExpiredRunnerLocations } from "../src/domain/mission/location-retention.ts";
import { createPostgresNetworkOperationsQueries } from "../src/domain/mission/network-operations-queries.ts";
import { reportMissionIncident, transitionMissionIncident, placeMissionSafetyHold, releaseMissionSafetyHold } from "../src/domain/mission/incident-management.ts";
import { createPostgresIncidentRepository } from "../src/domain/mission/postgres-incident-repository.ts";
import { PostgresCustodyEvidenceQueries } from "../src/domain/mission/postgres-custody-evidence-queries.ts";
import { runRunnerMigrations } from "../src/server/postgres-migrations.ts";
import { createPostgresCustodyAuthorization } from "../src/api/postgres-custody-authorization.ts";

const databaseUrl = process.env.DATABASE_URL;
test("PostgreSQL execution integration: migrations, concurrent dispatch, offer lifecycle, custody and outbox", async () => {
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required; start the local PostgreSQL service or use the CI PostgreSQL service.");
  }

  const adminUrl = new URL(databaseUrl);
  const baseDatabase = decodeURIComponent(adminUrl.pathname.slice(1));
  if (!["runner_dev", "runner_test"].includes(baseDatabase)) {
    throw new Error("DATABASE_URL must target runner_dev or runner_test; integration tests create and drop an isolated database.");
  }
  if (!["localhost", "127.0.0.1", "::1", "[::1]", "postgres"].includes(adminUrl.hostname)) {
    throw new Error("PostgreSQL integration tests are restricted to local or CI service hosts.");
  }

  const { Pool } = await import("pg");
  const adminPool = new Pool({ connectionString: databaseUrl, max: 1 });
  const isolatedDatabase = `runner_integration_${randomUUID().replaceAll("-", "")}`;
  let pool;
  let databaseCreated = false;

  try {
    await adminPool.query(`create database "${isolatedDatabase}"`);
    databaseCreated = true;
    const isolatedUrl = new URL(databaseUrl);
    isolatedUrl.pathname = `/${isolatedDatabase}`;
    pool = new Pool({ connectionString: isolatedUrl.toString(), max: 12 });
    const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
    const migrationDirectory = resolve(root, "database/migrations");
    const migrationFiles = (await readdir(migrationDirectory))
      .filter(file => file.endsWith(".sql"))
      .sort();
    const migrations = await Promise.all(migrationFiles.map(async name => ({
      name,
      sql: await readFile(resolve(migrationDirectory, name), "utf8"),
    })));
    const migrationRun = await runRunnerMigrations(pool, migrations);
    assert.equal(migrationRun.applied.length, migrationFiles.length,
      "the migration runner applies every checked-in migration to a clean PostgreSQL database");
    const replayedMigrationRun = await runRunnerMigrations(pool, migrations);
    assert.equal(replayedMigrationRun.skipped.length, migrationFiles.length,
      "a second migration run verifies checksums and safely skips unchanged migrations");

    const requester=randomUUID(),dispatcher=randomUUID(),runner=randomUUID(),runnerTwo=randomUUID(),mission=randomUUID();
    const legOne=randomUUID(),legTwo=randomUUID();
    const now=new Date(),start=new Date(now.getTime()-60_000),end=new Date(now.getTime()+3_600_000);
    const stamp=now.toISOString();

    const pushDevices=createPostgresPushDeviceStore(pool);
    const pushDeliveries=createPostgresPushDeliveryStore(pool);
    const pushDevice=await pushDevices.register({userId:requester,now:stamp,
      registration:{deviceId:"integration-device-1",token:"ExponentPushToken[integration_1234]",platform:"android"}});
    assert.equal(pushDevice.enabled,true);
    const reregistered=await pushDevices.register({userId:requester,now:stamp,
      registration:{deviceId:"integration-device-1",token:"ExponentPushToken[integration_1234]",platform:"android"}});
    assert.equal(reregistered.deviceId,"integration-device-1");
    const deviceRow=await pool.query(`select id from public.runner_push_devices where device_id=$1`,[pushDevice.deviceId]);
    await pool.query(`insert into public.push_notification_deliveries
      (outbox_message_id,user_id,device_id,event_type,route,title,body,available_at)
      values($1,$2,$3,'mission.status_changed',$4,'Mission updated','Mission status is now quoted.',$5)`,
      [randomUUID(),requester,deviceRow.rows[0].id,`/mission/${mission}`,stamp]);
    const pushBatch=await processPushDeliveries({store:pushDeliveries,now:stamp,
      transport:{async send(messages){return messages.map(()=>({status:"ok",id:randomUUID()}));},async receipts(){return new Map();}}});
    assert.deepEqual([pushBatch.claimed,pushBatch.sent],[1,1]);
    assert.equal(await pushDevices.revoke({userId:requester,deviceId:"integration-device-1",now:stamp}),true);
    assert.equal(await pushDevices.revoke({userId:runner,deviceId:"integration-device-1",now:stamp}),false);
    assert.equal((await pushDevices.list(requester))[0].disabledReason,"user_revoked");

    await pool.query(`insert into public.runner_profiles(runner_id,identity_status,qualification_status,is_active,
      vehicle_class,max_active_legs) values($1,'verified','qualified',true,'car',1)`,[runner]);
    await pool.query(`insert into public.runner_capabilities(runner_id,capability_code,status) values($1,'sealed_parcel','verified')`,[runner]);
    await pool.query(`insert into public.runner_jurisdictions(runner_id,country_code,status) values($1,'ZA','approved')`,[runner]);
    await pool.query(`insert into public.runner_availability_windows(runner_id,available_from,available_until,status)
      values($1,$2,$3,'available')`,[runner,start.toISOString(),end.toISOString()]);
    await pool.query(`insert into public.runner_profiles(runner_id,identity_status,qualification_status,is_active,
      vehicle_class,max_active_legs) values($1,'verified','pending',false,'car',1)`,[runnerTwo]);
    await pool.query(`insert into public.runner_capabilities(runner_id,capability_code,status) values($1,'sealed_parcel','verified')`,[runnerTwo]);
    await pool.query(`insert into public.runner_jurisdictions(runner_id,country_code,status) values($1,'ZA','approved')`,[runnerTwo]);
    await pool.query(`insert into public.runner_availability_windows(runner_id,available_from,available_until,status)
      values($1,$2,$3,'available')`,[runnerTwo,start.toISOString(),end.toISOString()]);
    await pool.query(`insert into public.missions(id,requester_id,status,category,manifest,pickup,destination,
      declared_value_minor,currency,version) values($1,$2,'open','parcel',$3::jsonb,$4::jsonb,$5::jsonb,1000,'ZAR',0)`,
      [mission,requester,JSON.stringify({description:"sealed parcel",weightGrams:500,requiredCapabilities:["sealed_parcel"],
        requiredVehicleClass:"car",prohibitedItemScreeningPassed:true}),
        JSON.stringify({countryCode:"ZA",locality:"Johannesburg",addressLine:"Origin",latitude:-26.2041,longitude:28.0473}),
        JSON.stringify({countryCode:"ZA",locality:"Johannesburg",addressLine:"Destination",latitude:-26.1076,longitude:28.0567})]);
    const pickupPoint={countryCode:"ZA",latitude:-26.2041,longitude:28.0473};
    const relayPoint={countryCode:"ZA",latitude:-26.1550,longitude:28.0520};
    const destinationPoint={countryCode:"ZA",latitude:-26.1076,longitude:28.0567};
    for(const [id,n] of [[legOne,1],[legTwo,2]]){
      const origin=n===1?pickupPoint:relayPoint;
      const destination=n===1?relayPoint:destinationPoint;
      await pool.query(`insert into public.mission_legs
        (id,mission_id,leg_number,mode,status,origin,destination,jurisdiction_codes,service_window_start,service_window_end)
        values($1,$2,$3,'car','open',$4::jsonb,$5::jsonb,array['ZA'],$6,$7)`,
        [id,mission,n,JSON.stringify(origin),JSON.stringify(destination),start.toISOString(),end.toISOString()]);
    }


    const network=createPostgresNetworkOperationsRepository(pool);
    await setRunnerLocationSharing({repository:network,authenticatedRunnerId:runner,enabled:true,now:stamp});
    assert.equal(await network.getLocationSharing(runner),true);
    const location={latitude:-26.2041,longitude:28.0473,accuracyMetres:12,capturedAt:stamp,sequence:1};
    const locationWrite=await ingestRunnerLocation({repository:network,authenticatedRunnerId:runner,location,now:stamp});
    assert.deepEqual(locationWrite,{ok:true,value:{status:"recorded"}});
    const staleLocation=await ingestRunnerLocation({repository:network,authenticatedRunnerId:runner,
      location:{...location,latitude:-26.2,sequence:1},now:stamp});
    assert.deepEqual(staleLocation,{ok:true,value:{status:"stale"}});
    await pool.query("update public.runner_location_snapshots set received_at=$2,expires_at=$3 where runner_id=$1",
      [runner,new Date(Date.parse(stamp)-120_000).toISOString(),new Date(Date.parse(stamp)-60_000).toISOString()]);
    const expiredDeleted=await purgeExpiredRunnerLocations({
      store:createPostgresRunnerLocationRetentionStore(pool),now:stamp,policy:{batchSize:10},
    });
    assert.equal(expiredDeleted,1,"expired latest-location snapshots are physically deleted");
    const afterExpiry=await pool.query("select runner_id from public.runner_location_snapshots where runner_id=$1",[runner]);
    assert.equal(afterExpiry.rows.length,0,"expired coordinates are not retained as historical breadcrumbs");
    const refreshedLocation=await ingestRunnerLocation({repository:network,authenticatedRunnerId:runner,
      location:{...location,sequence:2},now:stamp});
    assert.deepEqual(refreshedLocation,{ok:true,value:{status:"recorded"}});
    const storedLocation=await pool.query("select latitude,longitude,sequence from public.runner_location_snapshots where runner_id=$1",[runner]);
    assert.equal(storedLocation.rows[0].latitude,-26.2041,"duplicate or out-of-order device sequences cannot overwrite latest location");
    await setRunnerLocationSharing({repository:network,authenticatedRunnerId:runner,enabled:false,now:stamp});
    assert.equal(await network.getLocationSharing(runner),false);
    const withdrawnLocation=await pool.query("select runner_id from public.runner_location_snapshots where runner_id=$1",[runner]);
    assert.equal(withdrawnLocation.rows.length,0,"withdrawing consent deletes the latest location snapshot");
    const disabledWrite=await ingestRunnerLocation({repository:network,authenticatedRunnerId:runner,location:{...location,sequence:2},now:stamp});
    assert.deepEqual(disabledWrite,{ok:true,value:{status:"sharing_disabled"}});
    const availability=await updateRunnerAvailability({repository:network,authenticatedRunnerId:runnerTwo,
      window:{availableFrom:start.toISOString(),availableUntil:end.toISOString(),status:"unavailable"},now:stamp});
    assert.deepEqual(availability,{ok:true});
    const availabilityRows=await pool.query("select status from public.runner_availability_windows where runner_id=$1 and status <> 'cancelled'",[runnerTwo]);
    assert.deepEqual(availabilityRows.rows.map(row=>row.status),["unavailable"],
      "Runner availability updates replace overlapping availability windows atomically");

    const candidateQueries=createPostgresNetworkOperationsQueries(pool);
    const candidatePreview=await candidateQueries.getDispatcherCandidateRecommendations({
      principal:{actorId:dispatcher,role:"dispatcher"},legId:legOne,now:stamp,limit:10,
    });
    assert.ok(candidatePreview,"an open leg in its service window returns a recommendation set");
    assert.equal(candidatePreview.recommendations.length,1,
      "candidate recommendations exclude inactive, unqualified and unavailable profiles");
    assert.equal(candidatePreview.recommendations[0].runnerId,runner);
    assert.equal(candidatePreview.recommendations[0].straightLineDistanceKm,null,
      "location sharing withdrawal prevents location from influencing candidate ranking");
    assert.equal(candidatePreview.rankingBasis,"workload_only");

    // Re-enable active-mission consent and capture fresh device fixes for physical custody gates.
    await setRunnerLocationSharing({repository:network,authenticatedRunnerId:runner,enabled:true,now:stamp});
    await setRunnerLocationSharing({repository:network,authenticatedRunnerId:runnerTwo,enabled:true,now:stamp});
    const pickupFix=await ingestRunnerLocation({repository:network,authenticatedRunnerId:runner,
      location:{latitude:-26.2041,longitude:28.0473,accuracyMetres:12,capturedAt:stamp,sequence:3},now:stamp});
    const destinationFix=await ingestRunnerLocation({repository:network,authenticatedRunnerId:runnerTwo,
      location:{latitude:-26.1076,longitude:28.0567,accuracyMetres:10,capturedAt:stamp,sequence:1},now:stamp});
    assert.deepEqual(pickupFix,{ok:true,value:{status:"recorded"}});
    assert.deepEqual(destinationFix,{ok:true,value:{status:"recorded"}});

    const execution=createPostgresExecutionRepository(pool);
    const dispatch=createPostgresDispatchRepository(pool);
    const custody=createPostgresCustodyRepository(pool);
    const base={repository:dispatch,policy:{offerTtlSeconds:120,maxCandidates:10},now:stamp,dispatcherId:dispatcher};
    const targeted=await createDispatchOfferForLeg({...base,legId:legTwo,runnerId:runner,
      dispatcherRole:"dispatcher",offerId:randomUUID(),eventId:randomUUID(),
      idempotencyKey:"dispatch-targeted-integration-001"});
    assert.equal(targeted.ok,true,"a dispatcher-selected Runner can receive an offer for the selected open leg");
    assert.equal(targeted.offer.legId,legTwo);
    assert.equal(targeted.offer.runnerId,runner);
    const targetedDecline=await declineDispatchOffer({
      repository:execution,offerId:targeted.offer.id,authenticatedRunnerId:runner,now:stamp,
    });
    assert.equal(targetedDecline.ok,true,"declining the targeted offer leaves the leg open and releases pending capacity");
    const attempts=await Promise.all([
      createDispatchOffer({...base,offerId:randomUUID(),eventId:randomUUID(),idempotencyKey:"dispatch-worker-a"}),
      createDispatchOffer({...base,offerId:randomUUID(),eventId:randomUUID(),idempotencyKey:"dispatch-worker-b"}),
    ]);
    assert.equal(attempts.filter(x=>x.ok).length,1,"capacity and row locks must prevent concurrent over-dispatch");
    assert.equal(attempts.filter(x=>!x.ok&&x.reason==="NO_ELIGIBLE_RUNNER").length,1);
    const winning=attempts.find(x=>x.ok).offer;
    const readModels=createPostgresNetworkOperationsQueries(pool);
    const inbox=await readModels.getRunnerOfferInbox({authenticatedRunnerId:runner,now:stamp});
    assert.equal(inbox.length,1,"Runner inbox returns only the authenticated Runner's active offer");
    assert.equal(inbox[0].offerId,winning.id);
    const requesterTracking=await readModels.getMissionTracking({
      principal:{actorId:requester,role:"requester"},missionId:mission,now:stamp,
    });
    assert.equal(requesterTracking.missionId,mission);
    assert.equal(requesterTracking.legs.length,2);
    const forbiddenTracking=await readModels.getMissionTracking({
      principal:{actorId:runnerTwo,role:"runner"},missionId:mission,now:stamp,
    });
    assert.equal(forbiddenTracking,null,"a Runner not assigned to a mission cannot read its tracking view");
    const dispatcherQueue=await readModels.getDispatcherQueue({
      principal:{actorId:dispatcher,role:"dispatcher"},now:stamp,
    });
    assert.ok(dispatcherQueue.some(item=>item.activeOfferId===winning.id),
      "dispatcher queue includes the live offer for its leg");
    const replay=await createDispatchOffer({...base,offerId:randomUUID(),eventId:randomUUID(),idempotencyKey:winning.idempotencyKey});
    assert.equal(replay.ok,true);
    assert.equal(replay.offer.id,winning.id,"same dispatcher idempotency key returns the original offer");

    const wrongActor=await acceptDispatchOffer({repository:execution,offerId:winning.id,authenticatedRunnerId:requester,now:stamp});
    assert.deepEqual(wrongActor,{ok:false,reason:"FORBIDDEN"});
    const accepted=await acceptDispatchOffer({repository:execution,offerId:winning.id,authenticatedRunnerId:runner,now:stamp});
    assert.equal(accepted.ok,true);
    assert.equal(accepted.offer.status,"accepted");
    await pool.query("update public.runner_profiles set qualification_status='qualified',is_active=true where runner_id=$1",[runnerTwo]);
    const secondRunnerAvailability=await updateRunnerAvailability({repository:network,authenticatedRunnerId:runnerTwo,
      window:{availableFrom:start.toISOString(),availableUntil:end.toISOString(),status:"available"},now:stamp});
    assert.deepEqual(secondRunnerAvailability,{ok:true});
    const secondLegOffer=await createDispatchOfferForLeg({...base,legId:legTwo,runnerId:runnerTwo,
      dispatcherRole:"dispatcher",offerId:randomUUID(),eventId:randomUUID(),
      idempotencyKey:"dispatch-second-leg-integration-001"});
    assert.equal(secondLegOffer.ok,true,"the second leg is dispatched through the same eligibility and offer pipeline");
    const secondLegAcceptance=await acceptDispatchOffer({
      repository:execution,offerId:secondLegOffer.offer.id,authenticatedRunnerId:runnerTwo,now:stamp,
    });
    assert.equal(secondLegAcceptance.ok,true);
    assert.equal(secondLegAcceptance.offer.status,"accepted");
    const custodyAuthorization=createPostgresCustodyAuthorization(pool);
    const pickupAuthorization=await custodyAuthorization.authorizeIssue({
      principal:{actorId:requester,role:"requester"},missionId:mission,legId:winning.legId,purpose:"pickup",now:stamp,
    });
    assert.deepEqual(pickupAuthorization,{
      missionId:mission,legId:winning.legId,releasingActorId:requester,receivingActorId:runner,purpose:"pickup",
    });
    const finalDeliveryAuthorization=await custodyAuthorization.authorizeIssue({
      principal:{actorId:runnerTwo,role:"runner"},missionId:mission,legId:legTwo,purpose:"final_delivery",now:stamp,
    });
    assert.deepEqual(finalDeliveryAuthorization,{
      missionId:mission,legId:legTwo,releasingActorId:runnerTwo,receivingActorId:requester,purpose:"final_delivery",
    });
    const relayAuthorization=await custodyAuthorization.authorizeIssue({
      principal:{actorId:runner,role:"runner"},missionId:mission,legId:winning.legId,
      receivingLegId:legTwo,purpose:"relay_handover",now:stamp,
    });
    assert.deepEqual(relayAuthorization,{
      missionId:mission,legId:winning.legId,receivingLegId:legTwo,
      releasingActorId:runner,receivingActorId:runnerTwo,purpose:"relay_handover",
    });
    assert.equal(await custodyAuthorization.authorizeIssue({
      principal:{actorId:runnerTwo,role:"runner"},missionId:mission,legId:winning.legId,purpose:"final_delivery",now:stamp,
    }),null,"a Runner not assigned to the releasing leg cannot issue custody");
    const acceptedReplay=await acceptDispatchOffer({repository:execution,offerId:winning.id,authenticatedRunnerId:runner,now:stamp});
    assert.equal(acceptedReplay.ok,true);
    assert.equal(acceptedReplay.replayed,true);
    const declined=await declineDispatchOffer({repository:execution,offerId:winning.id,authenticatedRunnerId:runner,now:stamp});
    assert.deepEqual(declined,{ok:false,reason:"NOT_PENDING"});

    const invalidatedChallenge=await issueCustodyChallenge({repository:custody,crypto:productionCustodyCrypto,
      challengeId:randomUUID(),missionId:mission,legId:winning.legId,releasingActorId:runner,
      receivingActorId:requester,purpose:"final_delivery",now:stamp,ttlSeconds:120});
    assert.equal(invalidatedChallenge.ok,true);
    const reassignment=await reassignDispatchLeg({repository:execution,legId:winning.legId,now:stamp,
      actorId:dispatcher,actorRole:"dispatcher",reason:"operational reassignment test",idempotencyKey:"reassign-001"});
    assert.equal(reassignment.offersRevoked,1);
    assert.equal(reassignment.challengesInvalidated,1);
    const invalidRow=await pool.query("select status,invalidated_at from public.custody_handovers where challenge_id=$1",
      [invalidatedChallenge.challenge.id]);
    assert.equal(invalidRow.rows[0].status,"rejected");
    assert.ok(invalidRow.rows[0].invalidated_at);

    const duplicateKey="same-concurrent-command";
    const duplicateAttempts=await Promise.all([
      createDispatchOffer({...base,offerId:randomUUID(),eventId:randomUUID(),idempotencyKey:duplicateKey}),
      createDispatchOffer({...base,offerId:randomUUID(),eventId:randomUUID(),idempotencyKey:duplicateKey}),
    ]);
    assert.equal(duplicateAttempts.filter(x=>x.ok).length,2);
    assert.equal(duplicateAttempts[0].offer.id,duplicateAttempts[1].offer.id,
      "parallel retries with one idempotency key must resolve to one persisted offer");

    const duplicateOffer=duplicateAttempts[0].offer;
    const duplicateAccepted=await acceptDispatchOffer({repository:execution,offerId:duplicateOffer.id,
      authenticatedRunnerId:runner,now:stamp});
    assert.equal(duplicateAccepted.ok,true);
    const reassignmentReplay=await reassignDispatchLeg({repository:execution,legId:winning.legId,now:stamp,
      actorId:dispatcher,actorRole:"dispatcher",reason:"operational reassignment test",idempotencyKey:"reassign-001"});
    assert.deepEqual(reassignmentReplay,{offersRevoked:0,challengesInvalidated:0});
    const stillAccepted=await pool.query("select status from public.dispatch_offers where id=$1",[duplicateOffer.id]);
    assert.equal(stillAccepted.rows[0].status,"accepted","replayed reassignment must not revoke later work");

    const pickupAfterDispatch=await custodyAuthorization.authorizeIssue({
      principal:{actorId:requester,role:"requester"},missionId:mission,legId:winning.legId,purpose:"pickup",now:stamp,
    });
    assert.deepEqual(pickupAfterDispatch,pickupAuthorization);
    const pickupChallenge=await issueCustodyChallenge({repository:custody,crypto:productionCustodyCrypto,
      challengeId:randomUUID(),missionId:mission,legId:winning.legId,releasingActorId:requester,
      receivingActorId:runner,purpose:"pickup",now:stamp,ttlSeconds:120});
    assert.equal(pickupChallenge.ok,true);
    const pickupRelease=await confirmCustody({repository:custody,crypto:productionCustodyCrypto,
      challengeId:pickupChallenge.challenge.id,actorId:requester,token:pickupChallenge.plaintextToken,now:stamp});
    const pickupReceive=await confirmCustody({repository:custody,crypto:productionCustodyCrypto,
      challengeId:pickupChallenge.challenge.id,actorId:runner,token:pickupChallenge.plaintextToken,now:stamp});
    assert.equal(pickupRelease.ok,true);
    assert.equal(pickupRelease.challenge.status,"pending");
    assert.equal(pickupReceive.ok,true);
    assert.equal(pickupReceive.challenge.status,"confirmed");
    const pickupState=await pool.query("select m.status as mission_status,l.status as leg_status from public.missions m join public.mission_legs l on l.mission_id=m.id where m.id=$1 and l.id=$2",[mission,winning.legId]);
    assert.equal(pickupState.rows[0].mission_status,"in_custody");
    assert.equal(pickupState.rows[0].leg_status,"in_custody");
    const relayChallenge=await issueCustodyChallenge({repository:custody,crypto:productionCustodyCrypto,
      challengeId:randomUUID(),missionId:mission,legId:legOne,receivingLegId:legTwo,releasingActorId:runner,
      receivingActorId:runnerTwo,purpose:"relay_handover",now:stamp,ttlSeconds:120});
    assert.equal(relayChallenge.ok,true);
    const relayRelease=await confirmCustody({repository:custody,crypto:productionCustodyCrypto,
      challengeId:relayChallenge.challenge.id,actorId:runner,token:relayChallenge.plaintextToken,now:stamp});
    const relayReceive=await confirmCustody({repository:custody,crypto:productionCustodyCrypto,
      challengeId:relayChallenge.challenge.id,actorId:runnerTwo,token:relayChallenge.plaintextToken,now:stamp});
    assert.equal(relayRelease.ok,true);
    assert.equal(relayReceive.ok,true);
    assert.equal(relayReceive.challenge.status,"confirmed");

    const challenge=await issueCustodyChallenge({repository:custody,crypto:productionCustodyCrypto,
      challengeId:randomUUID(),missionId:mission,legId:legTwo,releasingActorId:runnerTwo,
      receivingActorId:requester,purpose:"final_delivery",now:stamp,ttlSeconds:120});
    assert.equal(challenge.ok,true);
    const token=challenge.plaintextToken;
    const [releaseA,releaseB]=await Promise.all([
      confirmCustody({repository:custody,crypto:productionCustodyCrypto,challengeId:challenge.challenge.id,
        actorId:runnerTwo,token,now:stamp}),
      confirmCustody({repository:custody,crypto:productionCustodyCrypto,challengeId:challenge.challenge.id,
        actorId:runnerTwo,token,now:stamp}),
    ]);
    assert.equal([releaseA,releaseB].filter(x=>x.ok).length,1,"concurrent same-party confirmation must be single-use");
    await pool.query("update public.runner_location_snapshots set captured_at=$2 where runner_id=$1",
      [runnerTwo,new Date(Date.parse(stamp)-121_000).toISOString()]);
    const staleGpsReceive=await confirmCustody({repository:custody,crypto:productionCustodyCrypto,
      challengeId:challenge.challenge.id,actorId:requester,token,now:stamp});
    assert.deepEqual(staleGpsReceive,{ok:false,reason:"CONFLICT"},
      "final handover cannot complete on an expired GPS fix");
    const stillPending=await pool.query("select status,receive_confirmed_at from public.custody_handovers where challenge_id=$1",
      [challenge.challenge.id]);
    assert.equal(stillPending.rows[0].status,"initiated");
    assert.equal(stillPending.rows[0].receive_confirmed_at,null,
      "failed GPS proof rolls back the second-party confirmation atomically");
    const gpsRefreshAt=new Date(Date.parse(stamp)+1000).toISOString();
    const refreshedDestinationFix=await ingestRunnerLocation({repository:network,authenticatedRunnerId:runnerTwo,
      location:{latitude:-26.1076,longitude:28.0567,accuracyMetres:10,capturedAt:gpsRefreshAt,sequence:2},now:gpsRefreshAt});
    assert.deepEqual(refreshedDestinationFix,{ok:true,value:{status:"recorded"}});
    const receive=await confirmCustody({repository:custody,crypto:productionCustodyCrypto,
      challengeId:challenge.challenge.id,actorId:requester,token,now:gpsRefreshAt});
    assert.equal(receive.ok,true);
    assert.equal(receive.challenge.status,"confirmed");
    const deliveredState=await pool.query("select m.status as mission_status,l.status as leg_status from public.missions m join public.mission_legs l on l.mission_id=m.id where m.id=$1 and l.id=$2",[mission,legTwo]);
    assert.equal(deliveredState.rows[0].mission_status,"delivered");
    assert.equal(deliveredState.rows[0].leg_status,"delivered");

    const evidenceInput={repository:custody,evidenceId:randomUUID(),challengeId:challenge.challenge.id,
      missionId:mission,legId:challenge.challenge.legId,actorId:runnerTwo,evidenceType:"handover_photo",
      storageRef:"custody/"+challenge.challenge.id+"/photo-001",contentSha256:"a".repeat(64),
      contentType:"image/jpeg",byteSize:2048,capturedAt:stamp,now:stamp,idempotencyKey:"evidence-photo-001"};
    const evidence=await recordCustodyEvidence(evidenceInput);
    assert.equal(evidence.ok,true);
    assert.equal(evidence.replayed,false);
    const evidenceReplay=await recordCustodyEvidence(evidenceInput);
    assert.equal(evidenceReplay.ok,true);
    assert.equal(evidenceReplay.replayed,true);
    const evidenceConflict=await recordCustodyEvidence({...evidenceInput,contentSha256:"b".repeat(64)});
    assert.deepEqual(evidenceConflict,{ok:false,reason:"CONFLICT"});
    const forbiddenEvidence=await recordCustodyEvidence({...evidenceInput,evidenceId:randomUUID(),
      actorId:runner,idempotencyKey:"evidence-forbidden"});
    assert.deepEqual(forbiddenEvidence,{ok:false,reason:"FORBIDDEN"});
    const evidenceRow=await pool.query("select encode(content_sha256,'hex') as digest,storage_ref from public.custody_evidence_records where id=$1",
      [evidenceInput.evidenceId]);
    assert.equal(evidenceRow.rows[0].digest,"a".repeat(64));
    assert.equal(evidenceRow.rows[0].storage_ref,evidenceInput.storageRef);
    const evidenceEvent=await pool.query("select event_type from public.mission_events where mission_id=$1 and event_type='custody.evidence_attached'",
      [mission]);
    assert.equal(evidenceEvent.rows.length,1);
    const evidenceReadModel=new PostgresCustodyEvidenceQueries(pool);
    const runnerEvidence=await evidenceReadModel.listEvidence({
      principal:{actorId:runnerTwo,role:"runner"},challengeId:challenge.challenge.id,
    });
    assert.equal(runnerEvidence.length,1);
    assert.equal(runnerEvidence[0].evidenceId,evidenceInput.evidenceId);
    assert.equal("storageRef" in runnerEvidence[0],false,"read model never exposes private storage keys");
    const otherRunnerEvidence=await evidenceReadModel.listEvidence({
      principal:{actorId:runner,role:"runner"},challengeId:challenge.challenge.id,
    });
    assert.equal(otherRunnerEvidence,null,"Runner without assignment to the evidence leg cannot read it");
    const requesterEvidence=await evidenceReadModel.listEvidence({
      principal:{actorId:requester,role:"requester"},challengeId:challenge.challenge.id,
    });
    assert.equal(requesterEvidence.length,1);
    await assert.rejects(pool.query("update public.custody_evidence_records set evidence_type='signature' where id=$1",
      [evidenceInput.evidenceId]),/append-only/);

    const expiryMission=randomUUID(),expiryLeg=randomUUID();
    await pool.query(`insert into public.missions(id,requester_id,status,category,manifest,pickup,destination,
      declared_value_minor,currency,version) values($1,$2,'assigned','parcel',$3::jsonb,$4::jsonb,$5::jsonb,1000,'ZAR',0)`,
      [expiryMission,requester,JSON.stringify({description:"expiry test",weightGrams:100,requiredCapabilities:[],
        prohibitedItemScreeningPassed:true}),JSON.stringify({countryCode:"ZA",locality:"Johannesburg",addressLine:"Expiry origin"}),
        JSON.stringify({countryCode:"ZA",locality:"Johannesburg",addressLine:"Expiry destination"})]);
    await pool.query(`insert into public.mission_legs(id,mission_id,leg_number,mode,status,origin,destination,
      jurisdiction_codes,assigned_runner_id,service_window_start,service_window_end)
      values($1,$2,1,'car','assigned',$3::jsonb,$4::jsonb,array['ZA'],$5,$6,$7)`,
      [expiryLeg,expiryMission,JSON.stringify({countryCode:"ZA"}),JSON.stringify({countryCode:"ZA"}),runner,
        start.toISOString(),end.toISOString()]);
    const expiring=await issueCustodyChallenge({repository:custody,crypto:productionCustodyCrypto,
      challengeId:randomUUID(),missionId:expiryMission,legId:expiryLeg,releasingActorId:runner,
      receivingActorId:requester,purpose:"final_delivery",now:stamp,ttlSeconds:30});
    assert.equal(expiring.ok,true);
    const expiredCount=await expireCustodyChallenges({repository:custody,
      now:new Date(Date.parse(stamp)+31_000).toISOString(),batchSize:10});
    assert.equal(expiredCount,1);
    const expiredRow=await pool.query("select status from public.custody_handovers where challenge_id=$1",[expiring.challenge.id]);
    assert.equal(expiredRow.rows[0].status,"expired");

    const outbox=createPostgresOutboxStore(pool);
    const sent=[];
    const deliveryNow=new Date(Date.now()+1000).toISOString();
    const batch=await processOutboxBatch({store:outbox,publisher:{async publish(message){sent.push(message.id);}},
      policy:{batchSize:50,leaseSeconds:30,maxAttempts:3,baseBackoffSeconds:2,maxBackoffSeconds:60},now:deliveryNow});
    assert.ok(batch.published>=1);
    assert.ok(sent.length>=1);
    const deadId=randomUUID();
    await pool.query(`insert into public.transactional_outbox(id,aggregate_id,event_type,payload)
      values($1,$2,'test.deadletter',$3::jsonb)`,[deadId,mission,JSON.stringify({test:true})]);
    const dead=await processOutboxBatch({store:outbox,publisher:{async publish(){throw new Error("provider unavailable");}},
      policy:{batchSize:10,leaseSeconds:30,maxAttempts:1,baseBackoffSeconds:1,maxBackoffSeconds:10},
      now:new Date(Date.now()+2000).toISOString()});
    assert.equal(dead.deadLettered,1);
    const deadRow=await pool.query("select dead_lettered_at from public.transactional_outbox where id=$1",[deadId]);
    assert.ok(deadRow.rows[0].dead_lettered_at);

    const outboxOperations=createPostgresOutboxOperationsStore(pool);
    const deadLetterList=await outboxOperations.listDeadLetters({limit:10});
    assert.ok(deadLetterList.some(item=>item.id===deadId));
    assert.equal("payload" in deadLetterList.find(item=>item.id===deadId),false,
      "operational dead-letter listing must not expose event payloads");
    const outboxMetrics=await outboxOperations.getMetrics();
    assert.ok(outboxMetrics.deadLettered>=1);
    assert.ok(outboxMetrics.published>=1);
    const replayInput={id:deadId,actorId:"integration-trust-operator",
      reason:"Provider restored; downstream idempotency verified",idempotencyKey:"replay-dead-letter-001",
      now:new Date(Date.now()+3000).toISOString()};
    assert.equal(await outboxOperations.replayDeadLetter(replayInput),"replayed");
    assert.equal(await outboxOperations.replayDeadLetter(replayInput),"already_replayed",
      "repeated replay requests with the same actor and idempotency key must not repeat the action");
    assert.equal(await outboxOperations.replayDeadLetter({...replayInput,id:randomUUID()}),"conflict",
      "an idempotency key cannot be reused for a different message");
    const replayedRow=await pool.query("select dead_lettered_at,attempts,available_at,lease_token,available_at >= $2::timestamptz as scheduled_on_or_after from public.transactional_outbox where id=$1",[deadId,replayInput.now]);
    assert.equal(replayedRow.rows[0].dead_lettered_at,null);
    assert.equal(replayedRow.rows[0].attempts,0);
    assert.equal(replayedRow.rows[0].lease_token,null);
    assert.equal(replayedRow.rows[0].scheduled_on_or_after,true, "replay must make the existing message available no earlier than the operator replay timestamp");
    const replayAudit=await pool.query("select actor_id,reason,idempotency_key from public.outbox_replay_audit where outbox_id=$1",[deadId]);
    assert.equal(replayAudit.rows.length,1);
    assert.equal(replayAudit.rows[0].actor_id,"integration-trust-operator");
    await assert.rejects(pool.query("update public.outbox_replay_audit set reason='tampered' where outbox_id=$1",[deadId]),
      /append-only/);

    const crashId=randomUUID();
    await pool.query(`insert into public.transactional_outbox(id,aggregate_id,event_type,payload)
      values($1,$2,'test.worker_crash',$3::jsonb)`,[crashId,mission,JSON.stringify({test:"lease recovery"})]);
    const firstLease=await outbox.claimBatch({now:deliveryNow,limit:1,leaseSeconds:5});
    assert.equal(firstLease[0].id,crashId);
    const recoveredLease=await outbox.claimBatch({now:new Date(Date.parse(deliveryNow)+6000).toISOString(),limit:1,leaseSeconds:5});
    assert.equal(recoveredLease[0].id,crashId,"expired worker lease must make an unacknowledged message claimable");
    assert.equal(recoveredLease[0].attempts,2);
    assert.notEqual(firstLease[0].leaseToken,recoveredLease[0].leaseToken,
      "every reclaim must rotate the fencing token");
    const staleAcknowledgement=await outbox.markPublished({
      id:crashId,leaseToken:firstLease[0].leaseToken,
      publishedAt:new Date(Date.parse(deliveryNow)+6000).toISOString(),
    });
    assert.equal(staleAcknowledgement,false,"a stale worker cannot acknowledge a reclaimed message");
    const currentAcknowledgement=await outbox.markPublished({
      id:crashId,leaseToken:recoveredLease[0].leaseToken,
      publishedAt:new Date(Date.parse(deliveryNow)+6000).toISOString(),
    });
    assert.equal(currentAcknowledgement,true,"only the current lease owner can acknowledge the message");

    const rollbackId=randomUUID();
    await assert.rejects(execution.transaction(async tx=>{
      await tx.createOffer({id:rollbackId,missionId:expiryMission,legId:expiryLeg,runnerId:runner,status:"offered",
        expiresAt:new Date(Date.now()+60_000).toISOString(),createdAt:new Date().toISOString(),version:1,
        dispatcherId:dispatcher,idempotencyKey:"rollback-test"});
      throw new Error("force rollback");
    }),/force rollback/);
    const rollbackRow=await pool.query("select id from public.dispatch_offers where id=$1",[rollbackId]);
    assert.equal(rollbackRow.rows.length,0,"business writes must roll back together");

    const incidents=createPostgresIncidentRepository(pool);
    const incidentInput={repository:incidents,id:randomUUID(),missionId:mission,actor:{actorId:requester,role:"requester"},
      idempotencyKey:"incident-report-001",category:"custody_dispute",severity:"high",
      title:"Custody handover disputed",description:"The receiving party disputes the recorded handover.",
      evidenceRefs:["evidence_ref_001"],now:stamp};
    const incident=await reportMissionIncident(incidentInput);
    assert.equal(incident.ok,true);
    const incidentReplay=await reportMissionIncident({...incidentInput,id:randomUUID()});
    assert.equal(incidentReplay.ok,true);
    assert.equal(incidentReplay.replayed,true);
    assert.equal(incidentReplay.incident.id,incident.incident.id,"incident reporting is idempotent for the authenticated reporter");
    const triaged=await transitionMissionIncident({repository:incidents,incidentId:incident.incident.id,
      actor:{actorId:dispatcher,role:"trust_operator"},expectedVersion:1,nextStatus:"triaged",
      idempotencyKey:"incident-triage-001",assignedOperatorId:dispatcher,now:stamp});
    assert.equal(triaged.ok,true);
    const resolved=await transitionMissionIncident({repository:incidents,incidentId:incident.incident.id,
      actor:{actorId:dispatcher,role:"trust_operator"},expectedVersion:2,nextStatus:"resolved",
      idempotencyKey:"case-close",resolutionCode:"handover_verified",
      resolutionNote:"Custody evidence reviewed and parties contacted.",now:stamp});
    assert.equal(resolved.ok,true);
    assert.equal(resolved.incident.status,"resolved");
    const incidentEvents=await pool.query("select sequence,event_type from public.mission_incident_events where incident_id=$1 order by sequence",[incident.incident.id]);
    assert.deepEqual(incidentEvents.rows.map(row=>row.event_type),["incident.reported","incident.triaged","incident.resolved"]);
    const safetyMission=randomUUID();
    await pool.query(`insert into public.missions(id,requester_id,status,category,manifest,pickup,destination,
      declared_value_minor,currency,version) values($1,$2,'open','parcel',$3::jsonb,$4::jsonb,$5::jsonb,1000,'ZAR',0)`,
      [safetyMission,requester,JSON.stringify({description:"safety hold integration",weightGrams:100,requiredCapabilities:[],
        prohibitedItemScreeningPassed:true}),JSON.stringify({countryCode:"ZA",locality:"Johannesburg",addressLine:"Safety origin"}),
        JSON.stringify({countryCode:"ZA",locality:"Johannesburg",addressLine:"Safety destination"})]);
    const safetyHold=await placeMissionSafetyHold({repository:incidents,missionId:safetyMission,
      actor:{actorId:dispatcher,role:"trust_operator"},reason:"Active safety review required",
      idempotencyKey:"safety-hold-integration-001",now:stamp});
    assert.deepEqual(safetyHold,{ok:true});
    const safetyHoldReplay=await placeMissionSafetyHold({repository:incidents,missionId:safetyMission,
      actor:{actorId:dispatcher,role:"trust_operator"},reason:"Active safety review required",
      idempotencyKey:"safety-hold-integration-001",now:stamp});
    assert.deepEqual(safetyHoldReplay,{ok:true,replayed:true});
    const heldMission=await pool.query("select status,version from public.missions where id=$1",[safetyMission]);
    assert.equal(heldMission.rows[0].status,"safety_hold");
    const releaseInput={repository:incidents,missionId:safetyMission,actor:{actorId:dispatcher,role:"trust_operator"},
      expectedVersion:Number(heldMission.rows[0].version),
      justification:"Trust review verified the route and confirmed the reported hazard is mitigated.",
      idempotencyKey:"safety-release-integration-001",now:stamp};
    const staleRelease=await releaseMissionSafetyHold({...releaseInput,expectedVersion:releaseInput.expectedVersion+1,
      idempotencyKey:"safety-release-stale-001"});
    assert.deepEqual(staleRelease,{ok:false,reason:"CONFLICT"},"stale mission versions cannot release a hold");
    const released=await releaseMissionSafetyHold(releaseInput);
    assert.deepEqual(released,{ok:true});
    const releaseReplay=await releaseMissionSafetyHold(releaseInput);
    assert.deepEqual(releaseReplay,{ok:true,replayed:true});
    const recoveredMission=await pool.query("select status,version from public.missions where id=$1",[safetyMission]);
    assert.equal(recoveredMission.rows[0].status,"open","release restores the exact pre-hold operational state");
    assert.equal(Number(recoveredMission.rows[0].version),Number(heldMission.rows[0].version)+1);
    const safetyAudit=await pool.query("select event_type,payload from public.mission_events where mission_id=$1 and event_type like 'mission.safety_hold_%' order by sequence",[safetyMission]);
    assert.deepEqual(safetyAudit.rows.map(row=>row.event_type),["mission.safety_hold_placed","mission.safety_hold_released"]);
    assert.match(safetyAudit.rows[1].payload.justification,/Trust review verified/);
  } finally {
    try {
      if (pool) await pool.end();
    } finally {
      try {
        if (databaseCreated) {
          await adminPool.query(`drop database "${isolatedDatabase}" with (force)`);
        }
      } finally {
        await adminPool.end();
      }
    }
  }
});
import { createPostgresPushDeviceStore, createPostgresPushDeliveryStore } from "../src/domain/mission/postgres-push-notifications.ts";
import { processPushDeliveries } from "../src/domain/mission/push-notifications.ts";
