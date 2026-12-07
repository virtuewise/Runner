//! Deterministic candidate ranking primitives for Runner dispatch.
//!
//! This crate ranks advisory candidates only. It does not authorize dispatch,
//! verify identity, establish jurisdictional permission, reserve capacity, or
//! create offers. The TypeScript/PostgreSQL dispatch transaction remains the
//! authoritative eligibility and assignment boundary.

#![forbid(unsafe_code)]
#![deny(missing_docs)]

use std::collections::HashSet;
use std::fmt;

/// Maximum number of candidate records accepted in one ranking request.
pub const MAX_INPUT_CANDIDATES: usize = 10_000;
/// Maximum number of candidates returned to the caller.
pub const MAX_OUTPUT_CANDIDATES: usize = 100;
const BASIS_POINTS: u128 = 10_000;
const DISTANCE_WEIGHT: u128 = 4_500;
const LOAD_WEIGHT: u128 = 2_500;
const RELIABILITY_WEIGHT: u128 = 1_500;
const AVAILABILITY_WEIGHT: u128 = 1_500;
const AVAILABILITY_SLACK_CAP_SECONDS: i128 = 3_600;

/// Candidate attributes supplied by trusted upstream Runner services.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Candidate {
    /// Stable Runner identifier.
    pub runner_id: String,
    /// Estimated route distance in whole metres.
    pub estimated_distance_meters: u64,
    /// Number of currently active mission legs.
    pub active_leg_count: u32,
    /// Maximum concurrent mission legs permitted by policy.
    pub capacity: u32,
    /// Reliability estimate in basis points, from 0 through 10,000.
    pub reliability_basis_points: u16,
    /// Unix timestamp, in seconds, until which the Runner is available.
    pub available_until_unix_seconds: i64,
}

/// Bounds and service deadline for a candidate-ranking request.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct RankingRequest {
    /// Service-window end as a Unix timestamp in seconds.
    pub service_window_end_unix_seconds: i64,
    /// Maximum acceptable estimated route distance in metres.
    pub max_distance_meters: u64,
    /// Maximum number of ranked candidates to return (1 through 100).
    pub max_candidates: usize,
}

/// A candidate and its deterministic, lower-is-better ranking score.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RankedCandidate {
    /// Stable Runner identifier.
    pub runner_id: String,
    /// Weighted penalty score; lower scores rank first.
    pub score: u32,
    /// Estimated route distance in metres.
    pub estimated_distance_meters: u64,
}

/// Invalid ranking input. Ineligible candidates are filtered, not errors.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RankingError {
    /// Request bounds are invalid or exceed supported limits.
    InvalidRequest,
    /// The input batch exceeds the bounded candidate limit.
    TooManyCandidates,
    /// A candidate contains inconsistent or malformed attributes.
    InvalidCandidate,
    /// A Runner identifier occurs more than once in the input batch.
    DuplicateRunner,
}

impl fmt::Display for RankingError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let message = match self {
            Self::InvalidRequest => "invalid candidate ranking request",
            Self::TooManyCandidates => "candidate batch exceeds the supported limit",
            Self::InvalidCandidate => "candidate contains invalid attributes",
            Self::DuplicateRunner => "candidate batch contains a duplicate Runner",
        };
        formatter.write_str(message)
    }
}

impl std::error::Error for RankingError {}

/// Rank a bounded set of candidates using deterministic integer arithmetic.
///
/// Candidates outside the distance limit, at capacity, or unavailable through
/// the service-window end are filtered. Malformed records fail the entire
/// request. Results are ordered by score, then distance, then Runner ID.
///
/// The score weights distance (45%), current capacity utilisation (25%),
/// reliability penalty (15%), and remaining availability slack (15%). These
/// are initial technical defaults, not a substitute for business policy review.
/// The score is advisory and must never bypass server-side revalidation.
pub fn rank_candidates(
    request: RankingRequest,
    candidates: &[Candidate],
) -> Result<Vec<RankedCandidate>, RankingError> {
    if request.max_distance_meters == 0
        || !(1..=MAX_OUTPUT_CANDIDATES).contains(&request.max_candidates)
    {
        return Err(RankingError::InvalidRequest);
    }
    if candidates.len() > MAX_INPUT_CANDIDATES {
        return Err(RankingError::TooManyCandidates);
    }

    let mut seen = HashSet::with_capacity(candidates.len());
    let mut ranked = Vec::with_capacity(candidates.len());

    for candidate in candidates {
        if candidate.runner_id.trim().is_empty()
            || candidate.runner_id.trim() != candidate.runner_id
            || candidate.capacity == 0
            || candidate.active_leg_count > candidate.capacity
            || candidate.reliability_basis_points > 10_000
        {
            return Err(RankingError::InvalidCandidate);
        }
        if !seen.insert(candidate.runner_id.as_str()) {
            return Err(RankingError::DuplicateRunner);
        }

        if candidate.estimated_distance_meters > request.max_distance_meters
            || candidate.active_leg_count == candidate.capacity
            || candidate.available_until_unix_seconds < request.service_window_end_unix_seconds
        {
            continue;
        }

        let distance_penalty = u128::from(candidate.estimated_distance_meters) * DISTANCE_WEIGHT
            / u128::from(request.max_distance_meters);
        let load_penalty =
            u128::from(candidate.active_leg_count) * LOAD_WEIGHT / u128::from(candidate.capacity);
        let reliability_penalty = (BASIS_POINTS - u128::from(candidate.reliability_basis_points))
            * RELIABILITY_WEIGHT
            / BASIS_POINTS;
        let slack_seconds = (i128::from(candidate.available_until_unix_seconds)
            - i128::from(request.service_window_end_unix_seconds))
        .min(AVAILABILITY_SLACK_CAP_SECONDS);
        let availability_penalty = (AVAILABILITY_SLACK_CAP_SECONDS - slack_seconds) as u128
            * AVAILABILITY_WEIGHT
            / AVAILABILITY_SLACK_CAP_SECONDS as u128;
        let score = distance_penalty + load_penalty + reliability_penalty + availability_penalty;

        ranked.push(RankedCandidate {
            runner_id: candidate.runner_id.clone(),
            score: u32::try_from(score).map_err(|_| RankingError::InvalidCandidate)?,
            estimated_distance_meters: candidate.estimated_distance_meters,
        });
    }

    ranked.sort_by(|left, right| {
        left.score
            .cmp(&right.score)
            .then_with(|| {
                left.estimated_distance_meters
                    .cmp(&right.estimated_distance_meters)
            })
            .then_with(|| left.runner_id.cmp(&right.runner_id))
    });
    ranked.truncate(request.max_candidates);
    Ok(ranked)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn candidate(
        runner_id: &str,
        distance: u64,
        active: u32,
        capacity: u32,
        reliability: u16,
        available_until: i64,
    ) -> Candidate {
        Candidate {
            runner_id: runner_id.to_owned(),
            estimated_distance_meters: distance,
            active_leg_count: active,
            capacity,
            reliability_basis_points: reliability,
            available_until_unix_seconds: available_until,
        }
    }

    fn request() -> RankingRequest {
        RankingRequest {
            service_window_end_unix_seconds: 1_000,
            max_distance_meters: 10_000,
            max_candidates: 10,
        }
    }

    #[test]
    fn ranks_closer_less_loaded_more_reliable_candidates_first() {
        let candidates = [
            candidate("runner-b", 8_000, 2, 3, 9_000, 5_000),
            candidate("runner-a", 1_000, 0, 3, 10_000, 5_000),
        ];
        let result = rank_candidates(request(), &candidates).expect("valid candidates");
        assert_eq!(result[0].runner_id, "runner-a");
        assert!(result[0].score < result[1].score);
    }

    #[test]
    fn filters_candidates_outside_policy_bounds() {
        let candidates = [
            candidate("too-far", 10_001, 0, 2, 10_000, 5_000),
            candidate("full", 100, 2, 2, 10_000, 5_000),
            candidate("unavailable", 100, 0, 2, 10_000, 999),
            candidate("eligible", 100, 0, 2, 10_000, 5_000),
        ];
        let result = rank_candidates(request(), &candidates).expect("valid candidates");
        assert_eq!(result.len(), 1);
        assert_eq!(result[0].runner_id, "eligible");
    }

    #[test]
    fn uses_stable_tie_breaking() {
        let candidates = [
            candidate("runner-z", 1_000, 0, 2, 10_000, 5_000),
            candidate("runner-a", 1_000, 0, 2, 10_000, 5_000),
        ];
        let result = rank_candidates(request(), &candidates).expect("valid candidates");
        assert_eq!(result[0].runner_id, "runner-a");
        assert_eq!(result[1].runner_id, "runner-z");
    }

    #[test]
    fn rejects_invalid_request_bounds() {
        let invalid = RankingRequest {
            max_distance_meters: 0,
            ..request()
        };
        assert_eq!(
            rank_candidates(invalid, &[]),
            Err(RankingError::InvalidRequest)
        );
        let invalid = RankingRequest {
            max_candidates: 101,
            ..request()
        };
        assert_eq!(
            rank_candidates(invalid, &[]),
            Err(RankingError::InvalidRequest)
        );
    }

    #[test]
    fn rejects_malformed_candidates_and_duplicate_ids() {
        let malformed = [candidate("runner-a", 1, 0, 0, 10_000, 5_000)];
        assert_eq!(
            rank_candidates(request(), &malformed),
            Err(RankingError::InvalidCandidate)
        );

        let duplicates = [
            candidate("runner-a", 1, 0, 2, 10_000, 5_000),
            candidate("runner-a", 2, 0, 2, 10_000, 5_000),
        ];
        assert_eq!(
            rank_candidates(request(), &duplicates),
            Err(RankingError::DuplicateRunner)
        );
    }

    #[test]
    fn bounds_input_batch_and_output_count() {
        let too_many = vec![candidate("runner", 1, 0, 2, 10_000, 5_000); MAX_INPUT_CANDIDATES + 1];
        assert_eq!(
            rank_candidates(request(), &too_many),
            Err(RankingError::TooManyCandidates)
        );

        let bounded = RankingRequest {
            max_candidates: 1,
            ..request()
        };
        let candidates = [
            candidate("runner-b", 2_000, 0, 2, 10_000, 5_000),
            candidate("runner-a", 1_000, 0, 2, 10_000, 5_000),
        ];
        let result = rank_candidates(bounded, &candidates).expect("valid candidates");
        assert_eq!(result.len(), 1);
        assert_eq!(result[0].runner_id, "runner-a");
    }
}

#[cfg(test)]
mod shared_contract_tests {
    use super::*;

    #[test]
    fn matches_the_shared_typescript_parity_fixture() {
        let fixture = include_str!("../../../fixtures/dispatch-ranking.tsv");
        let mut request = None;
        let mut candidates = Vec::new();
        let mut expected = Vec::new();

        for line in fixture
            .lines()
            .filter(|line| !line.is_empty() && !line.starts_with('#'))
        {
            let fields: Vec<&str> = line.split('|').collect();
            match fields[0] {
                "request" => {
                    request = Some(RankingRequest {
                        service_window_end_unix_seconds: fields[1].parse().unwrap(),
                        max_distance_meters: fields[2].parse().unwrap(),
                        max_candidates: fields[3].parse().unwrap(),
                    });
                }
                "candidate" => candidates.push(Candidate {
                    runner_id: fields[1].to_owned(),
                    estimated_distance_meters: fields[2].parse().unwrap(),
                    active_leg_count: fields[3].parse().unwrap(),
                    capacity: fields[4].parse().unwrap(),
                    reliability_basis_points: fields[5].parse().unwrap(),
                    available_until_unix_seconds: fields[6].parse().unwrap(),
                }),
                "expected" => expected.push(RankedCandidate {
                    runner_id: fields[1].to_owned(),
                    score: fields[2].parse().unwrap(),
                    estimated_distance_meters: fields[3].parse().unwrap(),
                }),
                _ => panic!("unknown fixture row"),
            }
        }

        assert_eq!(
            rank_candidates(request.expect("request row"), &candidates).unwrap(),
            expected
        );
    }
}
