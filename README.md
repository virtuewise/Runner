# RUNNER

<div align="center">

## The movement network for a world that never stops moving

**From the first request to the final handoff, RUNNER is being built to make every movement coordinated, accountable and visible.**

[Product vision](docs/PRODUCT/VISION.md) · [Architecture & decisions](docs/adr/) · [Documentation](docs/README.md) · [Go-live gates](docs/GO-LIVE.md)

</div>

---

> **RUNNER isn't about what you're carrying. It's about getting it there.**

The world has plenty of vehicles, couriers and marketplaces. What is still hard is coordinating the entire journey: the right people, the right capabilities, multiple handoffs, changing conditions and trustworthy proof that the destination was reached.

RUNNER is an ambitious, mission-centric logistics network and operating system designed to connect those pieces. A mission may be completed by one Runner or coordinated across multiple eligible Runner legs. Each handoff should be authorized, traceable and supported by evidence.

Our ambition is global. Our approach is disciplined: build a reliable operating core, prove it in real markets, earn trust, and expand with the right local partners and safeguards.

## The idea

<pre>
REQUEST  →  QUALIFY  →  PLAN  →  ASSIGN  →  HAND OFF  →  COMPLETE
   │           │         │        │          │            │
   └───────────┴─────────┴────────┴──────────┴────────────┘
                 One accountable mission record
</pre>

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

<strong>Early-stage engineering — not approved for production operations.</strong>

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

| Stage                   | Focus                                                          | Exit evidence                                                |
| ----------------------- | -------------------------------------------------------------- | ------------------------------------------------------------ |
| 1. Reliable core        | Mission integrity, authorization, dispatch and custody        | Passing automated and concurrency tests                     |
| 2. Real-world pilot     | Device validation, identity, support and controlled operations | Safe end-to-end pilot with measurable outcomes              |
| 3. Partner network      | Provider integrations, Runner onboarding and operational tooling | Verified capacity, service quality and partner controls      |
| 4. Market expansion     | Local compliance, localization, payments and regional operations | Repeatable unit economics and market-specific approvals      |
| 5. Network intelligence | Better capacity planning, exception prediction and optimization | Measurable improvements without weakening safety or fairness |

The sequence is intentional. We will not claim global coverage before local operations are proven.

## Technology foundation

The current repository is centered on:

- **Mobile:** Expo, React Native and TypeScript.
- **Backend foundations:** TypeScript and framework-neutral API boundaries.
- **Data:** PostgreSQL and versioned SQL migrations.
- **Compute exploration:** Rust for isolated, benchmarked dispatch computation; it is not yet the authoritative mission engine.
- **Quality:** automated tests, type checking, linting, dependency auditing and CI-based Android native builds.

Technology choices should serve reliability, portability, maintainability and the realities of operating a distributed network—not novelty for its own sake.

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

| Path                   | Purpose                                        |
| ---------------------- | ---------------------------------------------- |
| `app/`                 | Expo Router application                       |
| `src/domain/mission/`  | Mission domain, relay, dispatch and persistence logic |
| `src/api/`             | Framework-neutral API handlers                |
| `database/migrations/` | PostgreSQL schema evolution                    |
| `tests/`               | Unit and PostgreSQL integration tests         |
| `docs/PRODUCT/`        | Product vision and requirements                |
| `docs/adr/`            | Architecture decision records                 |
| `docs/OPERATIONS/`     | Development, CI and operational guidance      |
| `docs/GO-LIVE.md`      | Production readiness gates                    |

Start with [the documentation index](docs/README.md), [product vision](docs/PRODUCT/VISION.md), [PRD](docs/PRODUCT/PRD.md) and [contribution guide](CONTRIBUTING.md). Material architecture decisions belong in `docs/adr/`; complex proposals belong in `docs/rfcs/`.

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

<div align="center">

**One mission. Every handoff accountable. Every destination matters.**

*RUNNER — moving the world forward, one verified mission at a time.*

</div>
