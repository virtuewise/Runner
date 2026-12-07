# Rust Engineering

Runner uses Rust selectively for bounded, compute-intensive domain components. TypeScript remains the application orchestration layer and PostgreSQL remains the authoritative persistence and transaction boundary.

## Toolchain

- Stable Rust 1.100.1, pinned in `rust-toolchain.toml`.
- Rust 2024 edition.
- Workspace dependency lockfile committed.
- No nightly features.
- No unsafe Rust in the initial workspace.
- Third-party dependencies require a documented need, maintenance review and security review.

## Local validation

Install Rust through rustup, then run:

```sh
rustup show
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
cargo build --workspace --release --locked
```

## Dispatch ranking contract

`runner-dispatch-core` ranks candidate records using trusted, precomputed estimates. It uses bounded integer scoring and deterministic tie-breaking. It is not an eligibility or authorization engine.

The TypeScript dispatch transaction must revalidate identity, qualification, active status, capacity, capabilities, vehicle class, jurisdictions and service-window coverage before creating an offer. Candidate ranking must never reserve a Runner or mutate mission state.

## Integration gate

Before production integration, add parity fixtures against the TypeScript baseline, benchmark representative batches on supported deployment targets, review scoring weights with product/operations, and demonstrate a material benefit. Until then the Rust crate remains isolated and advisory.
