import { performance } from "node:perf_hooks";
import { rankCandidates } from "./dispatch-ranking-reference.mjs";

function dataset(size) {
  return Array.from({ length: size }, (_, index) => ({
    runnerId: `runner-${String(index).padStart(5, "0")}`,
    estimatedDistanceMeters: (index * 7919) % 100_000 + 1,
    activeLegCount: index % 4,
    capacity: 4,
    reliabilityBasisPoints: 7_500 + index % 2_501,
    availableUntilUnixSeconds: 2_000 + index % 7_200,
  }));
}

function percentile(sorted, value) {
  return sorted[Math.floor((sorted.length - 1) * value / 100)];
}

const request = {
  serviceWindowEndUnixSeconds: 1_000,
  maxDistanceMeters: 100_000,
  maxCandidates: 100,
};

for (const size of [10, 100, 1_000, 10_000]) {
  const candidates = dataset(size);
  for (let index = 0; index < 30; index += 1) rankCandidates(request, candidates);

  const samples = [];
  for (let index = 0; index < 120; index += 1) {
    const started = performance.now();
    rankCandidates(request, candidates);
    samples.push((performance.now() - started) * 1_000_000);
  }
  samples.sort((left, right) => left - right);
  process.stdout.write(`${JSON.stringify({
    implementation: "javascript",
    candidates: size,
    iterations: 120,
    p50_ns: Math.round(percentile(samples, 50)),
    p95_ns: Math.round(percentile(samples, 95)),
  })}\n`);
}
