# ADR-0005: Rust Compute Boundary

Status: Accepted for an isolated, advisory dispatch-ranking component. Date: 2026-12-07.

## Context

Runner's application and authoritative mission workflows are implemented in TypeScript with PostgreSQL persistence. Some future workloads may benefit from a memory-safe, low-overhead compute engine, but a wholesale rewrite would increase operational risk and duplicate business rules.

## Decision

Introduce a small Rust workspace, pinned to stable Rust 1.100.1 and edition 2024. The first crate is a dependency-free, deterministic dispatch candidate ranker.

The Rust ranker may order a bounded list of candidate Runner records using trusted upstream estimates for route distance, capacity utilisation, reliability and availability **Slack**. It does not calculate routes, authenticate identities, decide jurisdictional eligibility, reserve capacity, create offers, or mutate mission state.

TypeScript and PostgreSQL remain authoritative. Existing dispatch code must revalidate every candidate and retain transactional idempotency, event audit and outbox behavior. Rust results are advisory only.

## Constraints

- No unsafe Rust and no third-party crate dependencies in the initial workspace.
- Bound input batches and output counts; reject malformed input and duplicate Runner identifiers.
- Use integer arithmetic and stable tie-breaking for deterministic results.
- Pin CI actions to full commit SHAs and run formatting, Clippy, tests and release builds.
- Do not introduce a separate service, paid infrastructure, FFI or production traffic dependency in this milestone.
- Keep the mobile app and API orchestration in TypeScript.

## Consequences

The project gains a reproducible Rust toolchain and independent quality gate without changing production behavior. Performance claims remain unproven until the same representative workload is benchmarked against the TypeScript baseline. Integration is a later decision gated by parity tests, measured benefit, operational cost and review of ranking weights.
