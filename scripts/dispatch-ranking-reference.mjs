const MAX_INPUT_CANDIDATES = 10_000;
const MAX_OUTPUT_CANDIDATES = 100;
const BASIS_POINTS = 10_000n;
const DISTANCE_WEIGHT = 4_500n;
const LOAD_WEIGHT = 2_500n;
const RELIABILITY_WEIGHT = 1_500n;
const AVAILABILITY_WEIGHT = 1_500n;
const AVAILABILITY_SLACK_CAP_SECONDS = 3_600n;

function safeInteger(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

/**
 * Dependency-free JavaScript reference for the Rust dispatch ranker contract.
 * Uses BigInt for exact integer division and deterministic score parity.
 */
export function rankCandidates(request, candidates) {
  if (!safeInteger(request.maxDistanceMeters) || request.maxDistanceMeters === 0 ||
      !safeInteger(request.maxCandidates) || request.maxCandidates < 1 ||
      request.maxCandidates > MAX_OUTPUT_CANDIDATES ||
      !Number.isSafeInteger(request.serviceWindowEndUnixSeconds)) {
    throw new TypeError("invalid candidate ranking request");
  }
  if (!Array.isArray(candidates)) throw new TypeError("candidates must be an array");
  if (candidates.length > MAX_INPUT_CANDIDATES) {
    throw new RangeError("candidate batch exceeds the supported limit");
  }

  const seen = new Set();
  const ranked = [];
  const maxDistance = BigInt(request.maxDistanceMeters);
  const serviceEnd = BigInt(request.serviceWindowEndUnixSeconds);

  for (const candidate of candidates) {
    if (typeof candidate.runnerId !== "string" || candidate.runnerId.trim().length === 0 ||
        candidate.runnerId.trim() !== candidate.runnerId ||
        !safeInteger(candidate.estimatedDistanceMeters) ||
        !safeInteger(candidate.activeLegCount) || !safeInteger(candidate.capacity) ||
        candidate.capacity === 0 || candidate.activeLegCount > candidate.capacity ||
        !safeInteger(candidate.reliabilityBasisPoints) || candidate.reliabilityBasisPoints > 10_000 ||
        !Number.isSafeInteger(candidate.availableUntilUnixSeconds)) {
      throw new TypeError("candidate contains invalid attributes");
    }
    if (seen.has(candidate.runnerId)) throw new TypeError("candidate batch contains a duplicate Runner");
    seen.add(candidate.runnerId);

    if (candidate.estimatedDistanceMeters > request.maxDistanceMeters ||
        candidate.activeLegCount === candidate.capacity ||
        candidate.availableUntilUnixSeconds < request.serviceWindowEndUnixSeconds) continue;

    const distance = BigInt(candidate.estimatedDistanceMeters);
    const active = BigInt(candidate.activeLegCount);
    const capacity = BigInt(candidate.capacity);
    const reliability = BigInt(candidate.reliabilityBasisPoints);
    const slack = BigInt(candidate.availableUntilUnixSeconds) - serviceEnd;
    const cappedSlack = slack < AVAILABILITY_SLACK_CAP_SECONDS
      ? slack : AVAILABILITY_SLACK_CAP_SECONDS;
    const score =
      distance * DISTANCE_WEIGHT / maxDistance +
      active * LOAD_WEIGHT / capacity +
      (BASIS_POINTS - reliability) * RELIABILITY_WEIGHT / BASIS_POINTS +
      (AVAILABILITY_SLACK_CAP_SECONDS - cappedSlack) * AVAILABILITY_WEIGHT /
        AVAILABILITY_SLACK_CAP_SECONDS;
    ranked.push({
      runnerId: candidate.runnerId,
      score: Number(score),
      estimatedDistanceMeters: candidate.estimatedDistanceMeters,
    });
  }

  ranked.sort((left, right) =>
    left.score - right.score ||
    left.estimatedDistanceMeters - right.estimatedDistanceMeters ||
    (left.runnerId < right.runnerId ? -1 : left.runnerId > right.runnerId ? 1 : 0));
  return ranked.slice(0, request.maxCandidates);
}
