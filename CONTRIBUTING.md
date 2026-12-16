# Contributing to RUNNER

## Principles

Preserve mission, assignment, custody and audit invariants. Keep domain boundaries explicit. Fail closed on identity, screening and eligibility. Never log secrets, addresses or sensitive manifests. Record material decisions in ADRs and complex work in RFCs. Do not claim deployment without evidence.

## Toolchain

- Use Node.js 24 as declared in `.nvmrc`; the package engine is enforced by npm.
- Keep the npm lockfile committed and use `npm ci` for reproducible installs once the lockfile baseline is present.
- Do not add deprecated GitHub Actions or unsupported runtimes. Dependabot proposes weekly updates; review compatibility and changelogs before merging.
- Report suspected vulnerabilities through [`SECURITY.md`](SECURITY.md), not a public issue or pull request.

## Rust toolchain

- Use the stable Rust version pinned in `rust-toolchain.toml` and the Rust 2024 edition.
- Keep `Cargo.lock` committed; use `--locked` for CI and reproducible validation.
- Run `cargo fmt --all -- --check`,
  `cargo clippy --workspace --all-targets --locked -- -D warnings`, and
  `cargo test --workspace --locked` for Rust changes.
- Keep Rust components advisory until their contracts, parity tests and
  performance benefits are demonstrated. TypeScript/PostgreSQL remain
  authoritative for mission state and dispatch authorization.

## Workflow

1. Branch from current integration branch using feat/, fix/, docs/ or ops/ prefixes.
2. Link requirement, issue or RFC.
3. Use focused commits and Conventional Commit prefixes.
4. Update docs, tests, migration and changelog as needed.
5. Run npm test and npm run typecheck plus relevant integration tests.
6. Use draft PRs for incomplete work; mark ready only after acceptance criteria pass.

## Review checklist

- [ ] Requirements and acceptance criteria linked.
- [ ] Server-side authorization and negative paths tested.
- [ ] Idempotency, transactions and concurrency considered.
- [ ] PII and secrets protected.
- [ ] Migrations forward-compatible.
- [ ] Telemetry privacy-safe.
- [ ] Docs/runbooks updated.
- [ ] Security-sensitive findings reported privately through [`SECURITY.md`](SECURITY.md).
- [ ] CI passes and limitations disclosed.

## Style

Follow strict TypeScript config, explicit trust-boundary types, validated input, pure domain logic and dependency injection. Avoid unbounded retries and silent fallbacks.
