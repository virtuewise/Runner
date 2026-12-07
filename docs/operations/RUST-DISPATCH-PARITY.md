# Rust Dispatch Parity and Benchmark Protocol

## Purpose

The Rust candidate ranker is advisory compute only. The TypeScript/PostgreSQL dispatch transaction remains authoritative for identity, qualifications, capabilities, jurisdiction, availability, capacity, idempotency, offer creation, audit events and outbox delivery.

The shared fixture at `fixtures/dispatch-ranking.tsv` is consumed by both Rust unit tests and the JavaScript reference test. It defines integer inputs, filtering behavior, score outputs and deterministic ordering. The JavaScript reference uses `BigInt` for exact integer division; its numeric inputs are deliberately restricted to JavaScript safe integers.

## Run parity checks

```sh
cargo test --workspace --locked
node --test tests/dispatch-ranking-parity.test.mjs
```

Both suites must pass against the same fixture before changing either implementation. Extend the fixture with boundary cases whenever the contract changes. Keep the fixture ASCII identifiers for cross-runtime lexical ordering.

## Run benchmarks

Use the same machine, power profile, operating-system load and toolchain versions. Run each command separately after dependencies and build artifacts are already present:

```sh
cargo bench --locked -p runner-dispatch-core --bench ranking
node scripts/benchmark-dispatch-ranking.mjs
```

Each implementation uses deterministic datasets of 10, 100, 1,000 and 10,000 candidates, 30 warm-up iterations and 120 measured iterations. Results report p50 and p95 elapsed nanoseconds. Dataset construction is outside the measured region; ranking allocations and sorting are inside it.

Record CPU model, OS, Rust toolchain, Node version and both outputs when publishing a comparison. Repeat runs and compare distributions, not a single sample. These standalone harnesses are directional microbenchmarks, not production latency claims: they exclude database access, route estimation, serialization, process boundaries and transaction contention.

## Promotion gate

Do not route production dispatch through Rust until all of the following are true:

1. The shared contract has representative boundary fixtures and parity coverage.
2. Benchmarks show a repeatable, material benefit on supported deployment hardware.
3. Product and operations approve scoring weights and candidate semantics.
4. Rust output is compared in shadow mode against the approved TypeScript policy.
5. The existing transactional TypeScript path revalidates every candidate and can fall back without changing offer semantics.

No Rust result may authorize dispatch or bypass the transactional eligibility checks.

## Produce a comparable report

On a machine with the pinned Rust toolchain and the repository's supported Node.js version installed, run:

```sh
npm run benchmark:dispatch:compare
```

The command runs the optimized Rust benchmark and the JavaScript reference sequentially. It validates that both emitted all four dataset sizes, then prints one JSON report.

The report captures CPU model, operating system, architecture, logical CPU count, Node version, Rust compiler details, Cargo version, warm-up count, measured iteration count and p50/p95 results. Save the complete output alongside the commit SHA when sharing results. Do not compare reports from different machines as if they were controlled A/B measurements.

On Windows PowerShell, redirect the report to a file with:

```powershell
node scripts/compare-dispatch-benchmarks.mjs | Out-File -Encoding utf8 dispatch-benchmark-report.json
```
