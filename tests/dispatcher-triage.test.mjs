import test from "node:test";
import assert from "node:assert/strict";
import {
  assessDispatcherTriage,
  rankDispatcherQueueForTriage,
} from "../src/domain/mission/dispatcher-triage.ts";

const now = "2026-12-08T12:00:00.000Z";

function item(overrides = {}) {
  return {
    missionId: "mission",
    missionStatus: "assigned",
    missionCreatedAt: "2026-12-08T10:00:00.000Z",
    category: "parcel",
    pickup: {},
    destination: {},
    legId: "leg",
    legNumber: 1,
    legStatus: "assigned",
    serviceWindowStart: null,
    serviceWindowEnd: "2026-12-08T13:00:00.000Z",
    assignedRunnerId: "runner",
    activeOfferId: null,
    activeOfferStatus: null,
    offerExpiresAt: null,
    runnerLocationStatus: "fresh",
    runnerLocationExpiresAt: null,
    runnerLocation: null,
    ...overrides,
  };
}

test("triage exposes direct reasons and highest operational level without a score", () => {
  const critical = assessDispatcherTriage(item({
    missionStatus: "safety_hold",
    assignedRunnerId: null,
    activeOfferStatus: "offered",
    serviceWindowEnd: "2026-12-08T11:00:00.000Z",
  }), now);

  assert.deepEqual(critical, {
    level: "critical",
    label: "CRITICAL REVIEW",
    reasons: ["safety_hold", "service_window_breached", "runner_unassigned", "offer_pending"],
  });
});

test("triage distinguishes urgent, action-required, visibility-watch and standard work", () => {
  assert.equal(assessDispatcherTriage(item({ serviceWindowEnd: "2026-12-08T11:59:59.000Z" }), now).level, "urgent");
  assert.equal(assessDispatcherTriage(item({ assignedRunnerId: null }), now).level, "attention");
  assert.equal(assessDispatcherTriage(item({ runnerLocationStatus: "stale" }), now).level, "watch");
  assert.equal(assessDispatcherTriage(item(), now).level, "standard");
});

test("terminal legs do not acquire overdue or location visibility reasons", () => {
  const result = assessDispatcherTriage(item({
    legStatus: "delivered",
    serviceWindowEnd: "2026-12-08T09:00:00.000Z",
    runnerLocationStatus: "stale",
  }), now);
  assert.deepEqual(result.reasons, []);
  assert.equal(result.level, "standard");
});

test("queue triage ranks critical then breached then action then visibility and preserves stable ties", () => {
  const standard = item({ legId: "standard" });
  const watch = item({ legId: "watch", runnerLocationStatus: "unavailable" });
  const action = item({ legId: "action", assignedRunnerId: null });
  const urgentLater = item({ legId: "urgent-later", serviceWindowEnd: "2026-12-08T11:30:00.000Z" });
  const urgentEarlier = item({ legId: "urgent-earlier", serviceWindowEnd: "2026-12-08T11:00:00.000Z" });
  const critical = item({ legId: "critical", missionStatus: "disputed" });
  const input = [standard, watch, action, urgentLater, urgentEarlier, critical];

  assert.deepEqual(
    rankDispatcherQueueForTriage(input, now).map(entry => entry.legId),
    ["critical", "urgent-earlier", "urgent-later", "action", "watch", "standard"],
  );
  assert.deepEqual(input.map(entry => entry.legId), ["standard", "watch", "action", "urgent-later", "urgent-earlier", "critical"]);
});

test("invalid triage clocks fail closed", () => {
  assert.throws(() => assessDispatcherTriage(item(), "not-a-date"), /Invalid dispatcher triage time/);
  assert.throws(() => rankDispatcherQueueForTriage([], "not-a-date"), /Invalid dispatcher triage time/);
});
