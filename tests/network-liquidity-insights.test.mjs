import test from "node:test";
import assert from "node:assert/strict";
import { classifyNetworkLiquidity, mapNetworkLiquidityBucket } from "../src/domain/mission/network-liquidity-insights.ts";

test("classifies no demand and no supply without dividing by zero", () => {
  assert.deepEqual(classifyNetworkLiquidity({ availableCapacitySlots: 0, openLegDemand: 0 }),
    { supplyDemandRatio: null, status: "no_demand" });
  assert.deepEqual(classifyNetworkLiquidity({ availableCapacitySlots: 0, openLegDemand: 4 }),
    { supplyDemandRatio: 0, status: "no_supply" });
});

test("classifies undersupply, balance and surplus from available capacity", () => {
  assert.equal(classifyNetworkLiquidity({ availableCapacitySlots: 3, openLegDemand: 4 }).status, "undersupplied");
  assert.equal(classifyNetworkLiquidity({ availableCapacitySlots: 5, openLegDemand: 4 }).status, "balanced");
  assert.equal(classifyNetworkLiquidity({ availableCapacitySlots: 6, openLegDemand: 4 }).status, "surplus");
});

test("uses capacity slots rather than runner headcount for the supply-demand ratio", () => {
  const bucket = mapNetworkLiquidityBucket({
    countryCode: "ZA", bucketStart: "2026-12-04T10:00:00.000Z",
    authorizedAvailableRunners: 2, availableCapacitySlots: 8, openLegDemand: 4,
  });
  assert.equal(bucket.supplyDemandRatio, 2);
  assert.equal(bucket.status, "surplus");
});

test("rejects invalid counts", () => {
  assert.throws(() => classifyNetworkLiquidity({ availableCapacitySlots: -1, openLegDemand: 1 }), /Invalid network liquidity counts/);
  assert.throws(() => classifyNetworkLiquidity({ availableCapacitySlots: 1.5, openLegDemand: 1 }), /Invalid network liquidity counts/);
});
