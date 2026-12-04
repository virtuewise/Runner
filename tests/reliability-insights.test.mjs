import test from "node:test";
import assert from "node:assert/strict";
import { summarizeRunnerReliability } from "../src/domain/mission/reliability-insights.ts";

const windowStart = "2026-11-01T00:00:00.000Z";
const windowEnd = "2026-12-01T00:00:00.000Z";
const event = (runnerId, eventType, offerId, occurredAt = "2026-11-10T10:00:00.000Z") =>
  ({ runnerId, eventType, ...(offerId ? { offerId } : {}), occurredAt });

test("reliability matches offer outcomes to issued offers and separates mission and custody events", () => {
  const summary = summarizeRunnerReliability({ windowStart, windowEnd, events: [
    event("runner-a", "dispatch.offer_created", "offer-1"),
    event("runner-a", "dispatch.offer_created", "offer-2"),
    event("runner-a", "dispatch.offer_accepted", "offer-1"),
    event("runner-a", "dispatch.offer_declined", "offer-2"),
    event("runner-a", "mission.delivered"),
    event("runner-a", "custody.handover_confirmed"),
    event("runner-b", "dispatch.offer_created", "offer-3"),
    event("runner-b", "dispatch.offer_expired", "offer-3"),
    event("runner-b", "mission.failed"),
  ] });
  assert.deepEqual(summary[0], {
    runnerId: "runner-a", offersReceived: 2, offersAccepted: 1, offersDeclined: 1,
    offersExpired: 0, offersAwaitingOutcome: 0, resolvedOffers: 2, acceptanceRate: 0.5,
    completedMissions: 1, failedMissions: 0, confirmedHandovers: 1,
    evidenceLevel: "insufficient", windowStart, windowEnd,
  });
  assert.equal(summary[1].offersAwaitingOutcome, 0);
  assert.equal(summary[1].acceptanceRate, 0);
  assert.equal(summary[1].failedMissions, 1);
});

test("offers without a response remain pending and are not treated as declines", () => {
  const summary = summarizeRunnerReliability({ windowStart, windowEnd, events: [
    event("runner-a", "dispatch.offer_created", "offer-1"),
    event("runner-a", "dispatch.offer_created", "offer-2"),
    event("runner-a", "dispatch.offer_accepted", "offer-1"),
  ] })[0];
  assert.equal(summary.offersAwaitingOutcome, 1);
  assert.equal(summary.offersDeclined, 0);
  assert.equal(summary.acceptanceRate, 1);
});

test("responses for offers created outside the reporting cohort are excluded", () => {
  const summary = summarizeRunnerReliability({ windowStart, windowEnd, events: [
    event("runner-a", "dispatch.offer_accepted", "old-offer"),
    event("runner-a", "dispatch.offer_created", "new-offer"),
  ] })[0];
  assert.equal(summary.offersReceived, 1);
  assert.equal(summary.resolvedOffers, 0);
  assert.equal(summary.offersAwaitingOutcome, 1);
  assert.equal(summary.acceptanceRate, null);
});

test("events outside the half-open reporting window are excluded", () => {
  const summary = summarizeRunnerReliability({ windowStart, windowEnd, events: [
    event("runner-a", "dispatch.offer_created", "before", "2026-10-31T23:59:59.999Z"),
    event("runner-a", "dispatch.offer_created", "at-end", windowEnd),
    event("runner-a", "dispatch.offer_created", "in-window"),
    event("runner-a", "dispatch.offer_expired", "in-window"),
  ] })[0];
  assert.equal(summary.offersReceived, 1);
  assert.equal(summary.offersExpired, 1);
});

test("evidence levels describe resolved sample size, not performance", () => {
  const events = [];
  for (let index = 0; index < 30; index += 1) {
    events.push(event("runner-a", "dispatch.offer_created", "offer-" + index));
    events.push(event("runner-a", "dispatch.offer_accepted", "offer-" + index));
  }
  const summary = summarizeRunnerReliability({ windowStart, windowEnd, events })[0];
  assert.equal(summary.evidenceLevel, "established");
  assert.equal(summary.acceptanceRate, 1);
});

test("invalid reporting windows are rejected", () => {
  assert.throws(() => summarizeRunnerReliability({
    windowStart, windowEnd: windowStart, events: [],
  }), /Invalid reliability reporting window/);
});


test("offer responses are correlated correctly when input events arrive out of order", () => {
  const summary = summarizeRunnerReliability({ windowStart, windowEnd, events: [
    event("runner-a", "dispatch.offer_accepted", "offer-1", "2026-11-10T10:01:00.000Z"),
    event("runner-a", "dispatch.offer_created", "offer-1", "2026-11-10T10:00:00.000Z"),
  ] })[0];
  assert.equal(summary.offersReceived, 1);
  assert.equal(summary.offersAccepted, 1);
  assert.equal(summary.offersAwaitingOutcome, 0);
});
