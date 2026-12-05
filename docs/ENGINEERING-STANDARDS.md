# RUNNER Engineering Doctrine

**Status:** Active engineering policy  
**Applies to:** Application code, infrastructure, CI/CD, dependencies, operations and documentation

RUNNER is engineered as a safety-conscious, globally extensible movement network. Quality is a product feature. A change is not complete because it compiles or because a pull request was merged.

## Non-negotiable rules

1. **No knowingly stale or deprecated technology.** Use supported language runtimes, maintained libraries, current stable toolchains and supported GitHub Actions. Review upstream support status before adopting a dependency or platform.
2. **No knowingly failing main branch.** Required checks must pass before merge. A red check is a defect to diagnose, not a status to ignore.
3. **No silent skips.** Tests, type checks, migrations, security checks and build steps must fail loudly when required inputs or prerequisites are missing. A skipped check must explain why and must not be represented as validation.
4. **Reproducible dependency management.** Commit the npm lockfile and use `npm ci` in CI. Dependency updates must be reviewable, tested and automated through Dependabot. Do not introduce unbounded dependency ranges.
5. **Secure by default.** Least-privilege workflow permissions, verified server-side identity, secrets outside source control, input validation, auditable custody transitions and privacy-preserving telemetry.
6. **Production claims require production evidence.** Distinguish implemented code, automated validation, deployed infrastructure and real-world operational verification.
7. **Free-first development.** Prefer open-source software, local development, self-hostable components and free service tiers. No paid plan, hosted service, API, domain, certificate, device fleet or usage commitment may be purchased or activated without explicit owner approval.
8. **No hidden operating costs.** Document free-tier limits, quotas, retention, egress, build minutes and likely upgrade triggers before selecting a hosted service. A free tier is not a guarantee of zero future cost.
9. **Portable architecture.** Keep provider integrations behind interfaces, use standard protocols and make data export and migration possible. Avoid vendor lock-in where it does not create clear value.
10. **Operational readiness is part of delivery.** New services need health checks, structured logs, metrics, alerting, backups, restore procedures, runbooks and failure/retry behaviour appropriate to their risk.
11. **Small, reviewable delivery.** Use focused branches, conventional commits, clear pull requests, tests for behaviour and documented architectural decisions.
12. **No fake completeness.** Mocked providers and ephemeral CI infrastructure must be labelled as such. Never claim production availability, security certification or device validation without evidence.

## Runtime and toolchain baseline

- Node.js 24 is the repository baseline, defined by `.nvmrc` and `package.json`.
- GitHub Actions must use currently supported action releases and supported Node runtimes.
- TypeScript, Expo, React Native and PostgreSQL versions must remain within supported compatibility ranges.
- Use the lockfile as the source of truth for installed npm dependency versions.
- Review dependency health and security advisories continuously; upgrade deliberately rather than blindly following every newest release.

## Definition of done

A change is complete only when all applicable items are satisfied:

- [ ] Requirements and failure modes are understood.
- [ ] Implementation is typed, validated and covered by meaningful tests.
- [ ] CI checks pass on the exact proposed commit.
- [ ] Security, privacy, authorization and data-retention implications are reviewed.
- [ ] Database changes are reversible or have a documented safe rollout/rollback plan.
- [ ] Observability, operational ownership and recovery behaviour are addressed.
- [ ] Documentation and examples match the implementation.
- [ ] No secrets, generated build output or local environment files are committed.
- [ ] Any external service, cost, quota or production dependency is explicitly disclosed.
- [ ] The feature's maturity is accurately labelled: code, CI-validated, deployed, or field-verified.

## Zero-cost development policy

Development should remain possible with free/open-source tooling and local infrastructure wherever practical. Prefer local PostgreSQL, local emulators, deterministic test fixtures and GitHub's available free allowances. Production architecture must not assume that free tiers provide production-grade availability, backups, support or unlimited capacity.

Before any paid dependency is introduced, present:
- the capability it unlocks;
- free/open-source alternatives;
- expected monthly and usage-based costs;
- data residency, security and exit considerations;
- the approval required to activate it.

## Engineering decision record

Material choices belong in `docs/adr/`; cross-cutting proposals belong in `docs/rfcs/`. Record rejected alternatives and operational consequences, not just the chosen technology.
