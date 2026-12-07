use runner_dispatch_core::{Candidate, RankingRequest};
use std::hint::black_box;
use std::time::Instant;

fn dataset(size: usize) -> Vec<Candidate> {
    (0..size)
        .map(|index| Candidate {
            runner_id: format!("runner-{index:05}"),
            estimated_distance_meters: ((index * 7919) % 100_000 + 1) as u64,
            active_leg_count: (index % 4) as u32,
            capacity: 4,
            reliability_basis_points: (7_500 + index % 2_501) as u16,
            available_until_unix_seconds: 2_000 + (index % 7_200) as i64,
        })
        .collect()
}

fn percentile(sorted: &[u128], percentile: usize) -> u128 {
    let index = (sorted.len() - 1) * percentile / 100;
    sorted[index]
}

fn main() {
    for size in [10, 100, 1_000, 10_000] {
        let candidates = dataset(size);
        let request = RankingRequest {
            service_window_end_unix_seconds: 1_000,
            max_distance_meters: 100_000,
            max_candidates: 100,
        };
        for _ in 0..30 {
            black_box(
                runner_dispatch_core::rank_candidates(request, black_box(&candidates))
                    .expect("valid benchmark input"),
            );
        }

        let mut samples = Vec::with_capacity(120);
        for _ in 0..120 {
            let started = Instant::now();
            black_box(
                runner_dispatch_core::rank_candidates(request, black_box(&candidates))
                    .expect("valid benchmark input"),
            );
            samples.push(started.elapsed().as_nanos());
        }
        samples.sort_unstable();
        println!(
            "{{\"implementation\":\"rust\",\"candidates\":{size},\"iterations\":120,\"p50_ns\":{},\"p95_ns\":{}}}",
            percentile(&samples, 50),
            percentile(&samples, 95)
        );
    }
}
