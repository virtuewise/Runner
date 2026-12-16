# RUNNER

## The movement network for a world that never stops moving

[![Node.js CI and dependency audit](https://img.shields.io/github/actions/workflow/status/virtuewise/Runner/node.js.yml?branch=main&label=CI%20%2B%20dependency%20audit&logo=github)](https://github.com/virtuewise/Runner/actions/workflows/node.js.yml)
[![Mission Engine](https://img.shields.io/github/actions/workflow/status/virtuewise/Runner/mission-engine.yml?branch=main&label=mission%20engine&logo=postgresql)](https://github.com/virtuewise/Runner/actions/workflows/mission-engine.yml)
[![Android native build](https://img.shields.io/github/actions/workflow/status/virtuewise/Runner/android-native.yml?branch=main&label=android%20native&logo=android)](https://github.com/virtuewise/Runner/actions/workflows/android-native.yml)
[![Lint](https://img.shields.io/github/actions/workflow/status/virtuewise/Runner/super-linter.yml?branch=main&label=lint&logo=github)](https://github.com/virtuewise/Runner/actions/workflows/super-linter.yml)
[![Rust Engine](https://img.shields.io/github/actions/workflow/status/virtuewise/Runner/rust.yml?branch=main&label=rust&logo=rust)](https://github.com/virtuewise/Runner/actions/workflows/rust.yml)
[![Documentation validation](https://img.shields.io/github/actions/workflow/status/virtuewise/Runner/docs-validation.yml?branch=main&label=docs&logo=readthedocs)](https://github.com/virtuewise/Runner/actions/workflows/docs-validation.yml)
[![Dependency alerts](https://img.shields.io/github/vulnerability-alerts/virtuewise/Runner?label=dependency%20alerts&logo=github)](https://github.com/virtuewise/Runner/security/dependabot)
[![Dependency graph](https://deps.dev/badge/github/virtuewise/Runner)](https://deps.dev/repo/github/virtuewise/Runner)
[![Node version](https://img.shields.io/badge/node-24.x-339933?logo=node.js&logoColor=white)](.nvmrc)
[![License](https://img.shields.io/github/license/virtuewise/Runner)](LICENSE)

**From the first request to the final handoff, RUNNER is being built to make every movement coordinated, accountable and visible.**

[Product vision](docs/PRODUCT/VISION.md) · [Architecture & decisions](docs/adr/) · [Documentation](docs/README.md) · [Go-live gates](docs/GO-LIVE.md)

---

> **RUNNER isn't about what you're carrying. It's about getting it there.**

The world has plenty of vehicles, couriers and marketplaces. What is still hard is coordinating the entire journey: the right people, the right capabilities, multiple handoffs, changing conditions and trustworthy proof that the destination was reached.

RUNNER is an ambitious, mission-centric logistics network and operating system designed to connect those pieces. A mission may be completed by one Runner or coordinated across multiple eligible Runner legs. Each handoff should be authorized, traceable and supported by evidence.

Our ambition is global. Our approach is disciplined: build a reliable operating core, prove it in real markets, earn trust, and expand with the right local partners and safeguards.

## Repository status

| Area | Current signal | Source of truth |
| --- | --- | --- |
| Application and API | Early-stage engineering | [Go-live gates](docs/GO-LIVE.md) |
| TypeScript, dependency audit and Expo validation | Runs on every `main` push and pull request | [Node.js CI](.github/workflows/node.js.yml) |
| Mission and PostgreSQL integration | Runs with a PostgreSQL service in CI | [Mission Engine](.github/workflows/mission-engine.yml) |
| Android | Bundle and native builds run in CI | [Android workflows](.github/workflows/android-native.yml) |
| Rust compute | Format, Clippy, tests and release build run in CI | [Rust Engine](.github/workflows/rust.yml) |
| Documentation and API contract | OpenAPI and documentation checks run in CI | [Documentation validation](.github/workflows/docs-validation.yml) |
| Dependency and security posture | npm audit, Dependabot alerts and security controls are tracked | [Security documentation](docs/SECURITY-PRIVACY.md) |

Badges report the latest GitHub Actions state for `main`. They do not certify production readiness. The [go-live checklist](docs/GO-LIVE.md) remains the release authority.

## The idea

```text
REQUEST  →  QUALIFY  →  PLAN  →  ASSIGN  →  HAND OFF  →  COMPLETE
   │           │         │        │          │            │
   └───────────┴─────────┴────────┴──────────┴────────────┘
                 One accountable mission record
```

A requester defines the outcome. The network evaluates the mission and available capacity. Dispatch coordinates feasible work. Runners perform authorized legs. Custody evidence and mission events create an accountable record from origin to destination.

A route is a proposal, not a promise. A mission is not complete until its required evidence and confirmation rules are satisfied.

## What RUNNER is being built to deliver

- **Mission-first orchestration** — one coherent mission lifecycle rather than disconnected delivery tasks.
- **Flexible Runner capacity** — match work to verified identity, capabilities, vehicle, geography, capacity and availability.
- **Multi-leg relay coordination** — plan journeys that can involve multiple independently eligible Runners and handoff points.
- **Accountable custody** — record who handed over what, to whom, when and with which required evidence.
- **Risk-aware dispatch** — make eligibility, service windows, exceptions and operational constraints first-class decisions.
- **Transparent mission state** — give authorized participants a consistent view of progress and exceptions.
- **Partner-ready foundations** — design provider boundaries so identity, pricing, routing, notifications and other capabilities can be integrated without hard-wiring one vendor into the mission domain.
- **Resilient operations** — support idempotent commands, controlled retries, auditable transitions and safe degradation as the platform matures.

These are product capabilities and design goals at different stages of implementation—not a claim that every service is live today.

## Built for more than a courier app

RUNNER's long-term opportunity is to become shared movement infrastructure: a network that can coordinate people, local operators, fleet partners, hubs and specialist providers through a common mission and custody model.

Potential use cases include local delivery, business-to-business transfers, scheduled collections, multi-stop movement and partner-operated relay networks. Each category must pass operational, legal, insurance and safety review before it is enabled.

**The competitive ambition:** make coordination, trust and execution quality the product—not simply another map with a moving dot.

## Engineering principles

1. **Safety before speed.** Eligibility, restricted-item screening, human escalation and local legal requirements take priority over throughput.
2. **Evidence before claims.** Trust is earned through authorized, auditable events—not unsupported status labels.
3. **Feasibility before promises.** Every leg must be independently feasible; planned routes and estimated times must never be presented as guarantees.
4. **Privacy by design.** Collect the minimum location and personal data needed, gate sharing on consent, and limit retention and access.
5. **Provider-neutral core.** Keep business rules independent of replaceable external providers.
6. **Resilience by default.** Design for retries, duplicate requests, network interruptions, provider failures and operational exceptions.
7. **Measured quality.** Validate performance, reliability, security and unit economics before making service-level promises.
8. **Local proof, global architecture.** Respect local laws, infrastructure, languages, payment rails and operating realities in every market.

## Current engineering status

**Early-stage engineering — not approved for production operations.**

The repository currently contains foundations including:

- Expo / React Native application and navigation foundation.
- Mission domain model and mission lifecycle foundations.
- Relay candidate planning and dispatch-oriented read models.
- PostgreSQL schema and migration foundation.
- Framework-neutral API handlers and mission event-stream foundations.
- Consent- and freshness-aware location handling foundations.
- Experimental Rust dispatch-compute work, with TypeScript/PostgreSQL remaining authoritative.
- Automated unit, integration, type, lint, security and Android native-build validation.

The presence of a foundation does not mean its corresponding production service, provider, operational process or customer journey is deployed. See the [go-live checklist](docs/GO-LIVE.md) for the evidence still required.

## Roadmap: earn the right to scale

The sequence is intentional. We will not claim global coverage before local
operations are proven.

1. **Reliable core** — mission integrity, authorization, dispatch and custody.
   Exit evidence: passing automated and concurrency tests.
2. **Real-world pilot** — device validation, identity, support and controlled
   operations. Exit evidence: a safe end-to-end pilot with measurable outcomes.
3. **Partner network** — provider integrations, Runner onboarding and operational
   tooling. Exit evidence: verified capacity, service quality and partner controls.
4. **Market expansion** — local compliance, localization, payments and regional
   operations. Exit evidence: repeatable unit economics and market-specific
   approvals.
5. **Network intelligence** — better capacity planning, exception prediction and
   optimization. Exit evidence: measurable improvements without weakening safety
   or fairness.

## Technology foundation

The current repository is centered on:

- **Mobile:** Expo, React Native and TypeScript.
- **Backend foundations:** TypeScript and framework-neutral API boundaries.
- **Data:** PostgreSQL and versioned SQL migrations.
- **Compute exploration:** Rust for isolated, benchmarked dispatch computation; it is not yet the authoritative mission engine.
- **Quality:** automated tests, type checking, linting, dependency auditing and CI-based Android native builds.

Technology choices should serve reliability, portability, maintainability and the realities of operating a distributed network—not novelty for its own sake.

## Documentation map

Use the [documentation index](docs/README.md) to find the source of truth for each area. The shortest paths are:

- **Product direction:** [vision](docs/PRODUCT/VISION.md), [PRD](docs/PRODUCT/PRD.md) and [product foundation](docs/PRODUCT-FOUNDATION.md).
- **Architecture:** [architecture](docs/ARCHITECTURE.md), [data model](docs/DATA-MODEL.md), [API contract](docs/API-CONTRACT.md) and [ADRs](docs/adr/).
- **Engineering:** [local development](docs/OPERATIONS/LOCAL-DEVELOPMENT.md), [test strategy](docs/QUALITY/TEST-STRATEGY.md) and [contribution guide](CONTRIBUTING.md).
- **Operations:** [CI/CD](docs/OPERATIONS/CI-CD.md), [live tracking](docs/OPERATIONS/LIVE-MISSION-TRACKING.md), [runbooks](docs/runbooks/) and [release checklist](docs/OPERATIONS/RUNNER-RELEASE-CHECKLIST.md).
- **Security:** [security and privacy](docs/SECURITY-PRIVACY.md), [dependency risk acceptances](docs/SECURITY/DEPENDENCY-RISK-ACCEPTANCES.md) and the repository [security page](https://github.com/virtuewise/Runner/security).

Documentation uses the lifecycle vocabulary in [`docs/README.md`](docs/README.md). A document marked implemented is not automatically deployed, verified or operational.

## Get started

### Requirements

- Node.js 24 (see `.nvmrc`)
- npm
- Git
- Docker Engine with Docker Compose v2

### Local development

```bash
git clone https://github.com/virtuewise/Runner.git
cd Runner
cp .env.example .env
docker compose up -d postgres
npm ci
npm test
npm run typecheck
```

The test suite includes PostgreSQL integration coverage. It creates and drops a temporary database inside the local development database, so the local PostgreSQL service must be running. Read the [local development guide](docs/OPERATIONS/LOCAL-DEVELOPMENT.md) before running the full suite.

Use the scripts in `package.json` to start Expo. Native builds and physical-device validation are required before app release.

### Environment and credentials

Copy `.env.example` to `.env`. Compose database credentials are for local development only. Provider variables may be placeholders; they do not mean a provider or production identity service is configured. Never commit `.env`, tokens, private keys or real credentials.

## Repository guide

- `app/` — Expo Router application.
- `src/domain/mission/` — mission domain, relay, dispatch and persistence logic.
- `src/api/` — framework-neutral API handlers.
- `database/migrations/` — PostgreSQL schema evolution.
- `tests/` — unit and PostgreSQL integration tests.
- `docs/PRODUCT/` — product vision and requirements.
- `docs/adr/` — architecture decision records.
- `docs/OPERATIONS/` — development, CI and operational guidance.
- `docs/GO-LIVE.md` — production readiness gates.

Start with [the documentation index](docs/README.md), [product vision](docs/PRODUCT/VISION.md),
[PRD](docs/PRODUCT/PRD.md) and [contribution guide](CONTRIBUTING.md). Material
architecture decisions belong in `docs/adr/`; complex proposals belong in
`docs/rfcs/`.

## What is not claimed yet

RUNNER is not currently presented as a production logistics service. The following remain unproven, unconfigured or incomplete and must not be inferred from this codebase:

- Production identity provider and authenticated customer/Runner sessions.
- Production-hosted API, database, dispatch workers and operational infrastructure.
- Fully integrated pricing, routing, geocoding, ETA, payment and notification providers.
- Production-grade custody challenge issuance and end-to-end proof-of-delivery operations.
- Background live GPS tracking or unrestricted location sharing.
- Insurance, legal/compliance approvals, certifications or global operating permissions.
- Production service-level commitments, measured availability or validated unit economics.

The [go-live checklist](docs/GO-LIVE.md) is the source of truth for release approval. Production launch requires engineering, security, privacy, legal and operations sign-off.

## Build the movement network with us

We welcome thoughtful contributions to mission integrity, dispatch correctness, privacy, security, developer experience and operational reliability.

Before opening a pull request:

1. Read [CONTRIBUTING.md](CONTRIBUTING.md).
2. Review the relevant product requirements and architecture decisions.
3. Run the tests and checks relevant to your change.
4. Explain trade-offs, failure modes and how the change is validated.

---

**One mission. Every handoff accountable. Every destination matters.**

_RUNNER — moving the world forward, one verified mission at a time._
