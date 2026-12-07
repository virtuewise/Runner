# RUNNER System Architecture

**Status:** Architecture baseline; production deployment and provider integrations pending  
**Reviewed:** 2026-11-26

## Product boundary

RUNNER is a mission network for moving permitted items between people and organizations. A mission has a requester, item declaration, pickup and destination, eligibility constraints, quote, custody events and verifiable completion. It is not a ride-hailing trip or food-order clone.

## C4 — System context

```mermaid
flowchart LR
  Requester[Requester] --> RunnerSystem((RUNNER Platform))
  Courier[Runner] --> RunnerSystem
  Dispatch[Dispatcher] --> RunnerSystem
  Trust[Trust Operator] --> RunnerSystem
  RunnerSystem --> Identity[Identity Provider]
  RunnerSystem --> Maps[Routing / Maps Provider]
  RunnerSystem --> Screening[Manifest Screening]
  RunnerSystem --> Notify[Notification Provider]
  RunnerSystem --> Payments[Payment Provider]
```

External providers shown are architectural dependencies, not currently configured integrations.

## C4 — Container view

```mermaid
flowchart TB
  Mobile[Expo Client] --> API[Mission API Boundary]
  API --> Domain[Mission Domain Modules]
  Domain --> DB[(PostgreSQL)]
  API --> Auth[Authentication Adapter]
  Domain --> Screen[Manifest Screening Port]
  Domain --> Route[Distance / Routing Port]
  Domain --> Events[Transactional Events / Outbox]
  Events --> Notify[Notification Adapter]
```

The API exposes framework-neutral Fetch handlers and a bounded Node.js HTTP adapter. The shared bearer authenticator and RS256 remote-JWKS verifier are implemented; live issuer configuration and external provider adapters remain host responsibilities.

## C4 — Component boundaries

- Client: presentation, local interaction and authenticated API calls; never authoritative for pricing, eligibility, screening or custody.
- API: request parsing, authentication boundary, resource authorization, idempotency and error mapping.
- Mission domain: lifecycle, pricing contracts, policy, relay candidate planning and invariants.
- Persistence: PostgreSQL unit-of-work, mission projections, row locking, optimistic versions, events and idempotency receipts.
- Provider ports: identity, screening, routing, notifications and payments. Fail closed where safety or authorization depends on the provider.

## C4 — Mission API component view

```mermaid
flowchart TD
  HTTP[HTTP Adapter - pending] --> Handler[Fetch Mission Handler]
  Handler --> Auth[Principal Verification Port]
  Handler --> Commands[Mission Commands]
  Commands --> Policy[Lifecycle and Authorization Policy]
  Commands --> Pricing[Pricing Service Port]
  Commands --> Screening[Manifest Screening Port]
  Commands --> Routing[Distance / Routing Port]
  Commands --> Repo[Mission Repository / Unit of Work]
  Repo --> PG[(PostgreSQL Adapter)]
  Commands --> Audit[Mission Event Append]
```

The handler and domain command path are implemented. HTTP adapter, concrete principal verifier and external service adapters are injection points, not configured production components.

## Core domain concepts

Account, RunnerProfile, VehicleProfile, Mission, MissionLeg, MissionAssignment, CustodyHandover, MissionEvent, MissionProof, PaymentIntent/LedgerEntry and SafetyCase.

## Mission lifecycle

draft → quoted → open → assigned → in progress → delivered → closed.

Exceptional states include cancelled, expired, failed, disputed and safety_hold. State changes are server-authoritative, validated, idempotent, timestamped and attributable. GPS alone never proves custody.

## Non-negotiable controls

1. Runner identity, capability, vehicle, jurisdiction and capacity are verified before assignment.
2. Custody uses explicit authenticated handoff evidence.
3. GPS is supporting evidence, not proof of possession or delivery.
4. Prohibited/regulated item policy gates fail closed.
5. Addresses and location traces are private and purpose-limited.
6. Money and mission transitions are idempotent and auditable.
7. Abuse controls, fraud review and emergency escalation are core platform functions.

## Deployment evolution

Start with a modular monolith and explicit domain boundaries. Extract services only when independent scaling, team ownership or fault isolation justify it. PostgreSQL is the transactional source of truth. Avoid premature microservices and infrastructure.

## Current implementation status

Implemented in repository: Expo client foundation; mission domain engine; pricing and relay candidate planner; PostgreSQL schema/repository adapter; Fetch-based mission API; bounded Node HTTP adapter; shared bearer authentication; RS256 remote-JWKS verifier; supervised PostgreSQL API/outbox runtime; automated domain/API tests.

Implemented but not deployed: consent-gated Runner latest-location ingestion and transactional availability-window updates (migration 202611260003); domain validation and PostgreSQL adapter are covered by automated tests.

Not implemented or deployed: live identity-provider configuration, authenticated consent UI/endpoints, location expiry worker, screening/routing integrations, dispatch workers, custody challenge issuance, payments, realtime updates, cloud topology, observability deployment and native release builds.

See [ADR index](adr/README.md), [data model](DATA-MODEL.md), [security plan](SECURITY-PRIVACY.md) and [go-live checklist](GO-LIVE.md).
