export type NetworkLiquidityStatus = "no_demand" | "no_supply" | "undersupplied" | "balanced" | "surplus";

export interface NetworkLiquidityBucket {
  readonly countryCode: string;
  readonly bucketStart: string;
  readonly authorizedAvailableRunners: number;
  readonly availableCapacitySlots: number;
  readonly openLegDemand: number;
  readonly supplyDemandRatio: number | null;
  readonly status: NetworkLiquidityStatus;
}

/** Coarse planning signal only; it is not a per-leg eligibility guarantee. */
export function classifyNetworkLiquidity(input: {
  readonly availableCapacitySlots: number;
  readonly openLegDemand: number;
}): { readonly supplyDemandRatio: number | null; readonly status: NetworkLiquidityStatus } {
  const { availableCapacitySlots: supply, openLegDemand: demand } = input;
  if (!Number.isSafeInteger(supply) || supply < 0 || !Number.isSafeInteger(demand) || demand < 0)
    throw new Error("Invalid network liquidity counts");
  if (demand === 0) return { supplyDemandRatio: null, status: "no_demand" };
  if (supply === 0) return { supplyDemandRatio: 0, status: "no_supply" };
  const ratio = supply / demand;
  return {
    supplyDemandRatio: ratio,
    status: ratio < 1 ? "undersupplied" : ratio < 1.5 ? "balanced" : "surplus",
  };
}

export function mapNetworkLiquidityBucket(input: {
  readonly countryCode: string;
  readonly bucketStart: string;
  readonly authorizedAvailableRunners: number;
  readonly availableCapacitySlots: number;
  readonly openLegDemand: number;
}): NetworkLiquidityBucket {
  const classification = classifyNetworkLiquidity(input);
  return { ...input, ...classification };
}
