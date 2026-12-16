# RUNNER documentation

Documentation is part of the engineering system. Each artifact must state status, owner, review date, evidence and related implementation. Never describe a proposal as deployed or verified.

## Start here

| Need | Read |
| --- | --- |
| Understand the product | [Vision](PRODUCT/VISION.md) · [PRD](PRODUCT/PRD.md) · [Product foundation](PRODUCT-FOUNDATION.md) |
| Understand the system | [Architecture](ARCHITECTURE.md) · [Data model](DATA-MODEL.md) · [API contract](API-CONTRACT.md) · [ADRs](adr/) |
| Run the repository locally | [Local development](OPERATIONS/LOCAL-DEVELOPMENT.md) · [Engineering standards](ENGINEERING-STANDARDS.md) · [Contribution guide](../CONTRIBUTING.md) |
| Operate the platform | [CI/CD](OPERATIONS/CI-CD.md) · [Observability](OPERATIONS/OBSERVABILITY.md) · [Runbooks](runbooks/) · [Disaster recovery](OPERATIONS/INFRASTRUCTURE-DR.md) |
| Review security and privacy | [Security policy](../SECURITY.md) · [Security and privacy](SECURITY-PRIVACY.md) · [Dependency risk acceptances](SECURITY/DEPENDENCY-RISK-ACCEPTANCES.md) · [Custody evidence](OPERATIONS/CUSTODY-EVIDENCE-INTEGRITY.md) |
| Assess release readiness | [Runner acceptance](OPERATIONS/RUNNER-1.0-ACCEPTANCE.md) · [Release checklist](OPERATIONS/RUNNER-RELEASE-CHECKLIST.md) · [Go-live gates](GO-LIVE.md) |

The repository readme is the entry point for project status and dynamic CI badges. This index is the source map for design, implementation, verification and operations documents.

## Lifecycle

| Phase          | Required artifacts                                             | Exit evidence                                  |
| -------------- | -------------------------------------------------------------- | ---------------------------------------------- |
| Discovery      | Vision, personas, competitive research, PRD, KPIs, UX research | Validated problem and measurable outcomes      |
| Architecture   | C4 views, ADRs, data model, API contracts, threat model        | Reviewed boundaries and recorded decisions     |
| Implementation | RFCs, code, tests, developer docs, migrations                  | CI green and review approved                   |
| Verification   | Test plan, integration and end-to-end tests, performance, UAT  | Acceptance criteria and defects dispositioned  |
| Operations     | CI/CD, IaC, observability, runbooks, DR                        | Operational readiness and rollback evidence    |
| Release        | Changelog, user guides, API portal, go-live checklist          | Named sign-offs and monitored rollout          |

## Status vocabulary

Proposed · Accepted · In progress · Implemented · Verified · Operational · Deprecated. Implemented does not mean deployed; verified must name environment and evidence.

## Evidence and ownership rules

- Every operational or security document names an owner and review date.
- Claims about CI, builds, migrations or provider readiness link to a workflow, artifact, log or named environment.
- A design document describes intent. It does not prove that the corresponding code or service is deployed.
- Release approval comes from [GO-LIVE.md](GO-LIVE.md), not from a readme badge or a passing unit test alone.

## Detailed index

- Engineering governance: ENGINEERING-STANDARDS.md
- Security: ../SECURITY.md, SECURITY-PRIVACY.md, SECURITY/DEPENDENCY-RISK-ACCEPTANCES.md
- Product: PRODUCT/VISION.md, PRODUCT/PRD.md, PRODUCT/COMPETITIVE-RESEARCH.md, PRODUCT/METRICS-TELEMETRY.md, PRODUCT/UX-ACCESSIBILITY.md
- Architecture: ARCHITECTURE.md, adr/, DATA-MODEL.md, API-CONTRACT.md, SECURITY-PRIVACY.md
- Quality: QUALITY/TEST-STRATEGY.md, QUALITY/PERFORMANCE.md, QUALITY/UAT.md
- Operations: OPERATIONS/LOCAL-DEVELOPMENT.md, OPERATIONS/NODE-HTTP-ADAPTER.md, OPERATIONS/NODE-RUNTIME-COMPOSITION.md,
  OPERATIONS/OUTBOX-WORKER-RUNTIME.md, OPERATIONS/POSTGRES-POOL-READINESS.md, OPERATIONS/POSTGRES-MIGRATIONS.md,
  OPERATIONS/POSTGRES-RUNTIME-COMPOSITION.md, OPERATIONS/RUNNER-PROCESS-SUPERVISION.md, OPERATIONS/SUPERVISED-POSTGRES-RUNTIME.md, OPERATIONS/CI-CD.md,
  OPERATIONS/INFRASTRUCTURE-DR.md, OPERATIONS/OBSERVABILITY.md, runbooks/
- Delivery: RELEASE.md, GO-LIVE.md, rfcs/, ../CONTRIBUTING.md, ../CHANGELOG.md, ../.env.example

## Current baseline

Expo client foundation, mission domain engine, relay candidate planner, PostgreSQL schema/repository adapter and initial Fetch-based mission API. Production deployment and external provider integrations remain pending.

## Automated documentation checks

Documentation changes trigger the [Documentation validation workflow](../.github/workflows/docs-validation.yml).
The workflow currently validates the OpenAPI contract and installs the locked dependency set.
Other CI workflows validate TypeScript, dependency advisories, mission/PostgreSQL integration,
Android builds, Rust and linter rules. See the repository [status badges](../README.md#repository-status)
for the latest `main` results.
