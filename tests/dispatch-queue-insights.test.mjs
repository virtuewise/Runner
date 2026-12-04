import test from "node:test";
import assert from "node:assert/strict";
import {
  filterDispatcherQueue,
  summarizeDispatcherQueue,
} from "../src/domain/mission/dispatch-queue-insights.ts";

const now = "2026-12-04T12:00:00.000Z";
function item(overrides = {}) {
  return {
    missionId: "mission",
    missionStatus: "assigned",
    missionCreatedAt: "2026-12-04T10:00:00.000Z",
    category: "parcel",
    pickup: {},
    destination: {},
    legId: "leg",
    legNumber: 1,
    legStatus: "assigned",
    serviceWindowStart: null,
    serviceWindowEnd: "2026-12-04T11:00:00.000Z",
    assignedRunnerId: "runner",
    activeOfferId: null,
    activeOfferStatus: null,
    offerExpiresAt: null,
    runnerLocation: null,
    ...overrides,
  };
}

test("dispatcher summary counts operational exceptions and oldest mission age", () => {
  const items = [
    item({missionStatus:"safety_hold",assignedRunnerId:null,activeOfferStatus:"offered"}),
    item({missionId:"late",legId:"late-leg",missionStatus:"runner_en_route",runnerLocation:{latitude:1,longitude:2,accuracyMetres:5,capturedAt:now,expiresAt:"2026-12-04T12:05:00.000Z"}}),
    item({missionId:"complete",legId:"complete-leg",legStatus:"delivered",serviceWindowEnd:"2026-12-04T09:00:00.000Z"}),
  ];
  assert.deepEqual(summarizeDispatcherQueue(items,now),{
    activeLegs:3,priority:1,unassigned:1,offersPending:1,locationGaps:2,overdue:2,
    oldestMissionAgeSeconds:7200,
  });
});

test("dispatcher filters preserve source ordering and isolate the requested exception", () => {
  const priority = item({missionId:"priority",legId:"priority-leg",missionStatus:"disputed"});
  const unassigned = item({missionId:"unassigned",legId:"unassigned-leg",assignedRunnerId:null,serviceWindowEnd:null});
  const pending = item({missionId:"pending",legId:"pending-leg",activeOfferStatus:"offered",serviceWindowEnd:null});
  const locationGap = item({missionId:"location",legId:"location-leg",serviceWindowEnd:null});
  const overdue = item({missionId:"overdue",legId:"overdue-leg",serviceWindowEnd:"2026-12-04T11:59:59.000Z"});
  const items = [priority,unassigned,pending,locationGap,overdue];

  assert.deepEqual(filterDispatcherQueue(items,"all",now),items);
  assert.deepEqual(filterDispatcherQueue(items,"priority",now),[priority]);
  assert.deepEqual(filterDispatcherQueue(items,"unassigned",now),[unassigned]);
  assert.deepEqual(filterDispatcherQueue(items,"offer_pending",now),[pending]);
  assert.deepEqual(filterDispatcherQueue(items,"location_gap",now),[priority,locationGap,overdue]);
  assert.deepEqual(filterDispatcherQueue(items,"overdue",now),[priority,locationGap,overdue]);
});

test("service-window deadline is not overdue at the exact boundary and terminal legs are excluded", () => {
  const atDeadline = item({serviceWindowEnd:now});
  const delivered = item({legStatus:"delivered",serviceWindowEnd:"2026-12-04T09:00:00.000Z"});
  assert.equal(summarizeDispatcherQueue([atDeadline,delivered],now).overdue,0);
  assert.deepEqual(filterDispatcherQueue([atDeadline,delivered],"overdue",now),[]);
});

test("invalid time inputs fail closed instead of silently misclassifying the queue", () => {
  assert.throws(()=>summarizeDispatcherQueue([],"not-a-date"),/Invalid dispatcher queue summary time/);
  assert.throws(()=>filterDispatcherQueue([],"overdue","not-a-date"),/Invalid dispatcher queue filter time/);
});
