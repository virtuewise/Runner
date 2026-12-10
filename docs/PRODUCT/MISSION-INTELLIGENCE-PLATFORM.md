# Runner Mission Intelligence Platform

> Product and engineering contract for the first complete, verified requester-to-runner delivery journey.

## Product thesis

Runner should feel like a trusted logistics network, not a form wrapped around a map. Every screen must expose the operational truth that a person needs to make the next safe decision. The server owns mission state; the mobile client presents it, captures authorized evidence and remains useful through interruptions.

This platform composes existing domain capabilities rather than creating a second source of truth.

## System boundaries

- **Native app:** role-aware workflows, accessible localized UI, map rendering, consent prompts, encrypted local queue and explicit user actions.
- **Runner API:** authentication, authorization, mission commands, dispatch decisions, custody challenge validation, event replay and operational projections.
- **Supabase/Postgres:** durable mission/leg state, append-only event records, custody/evidence metadata, consented location snapshots, idempotency and transactional outbox.
- **Cloudflare runtime:** API edge, routing and bounded integration adapters. It must not bypass domain authorization or become a second mission database.
- **External providers:** routing, map tiles and manifest screening are replaceable adapters. Provider failure must be visible and must not mutate mission state.

## Five product capabilities

### 1. Mission Intelligence

**User outcome:** requester, runner and dispatcher can understand where a mission is, what happens next and how trustworthy the latest location is.

- Compose pickup, destination and relay-leg geometry from the authorized mission projection.
- Show location capture time, accuracy, consent status and freshness. Distinguish live, stale, unavailable, offline and provider-degraded states.
- Fit all relevant stops and the consented runner marker; provide retry and graceful map fallback.
- Use event replay for prompt changes and periodic snapshot refresh for location freshness.
- Use fresh, accurate, consented GPS proximity as a necessary physical proof at pickup and final-delivery handover. GPS never completes a mission by itself: both authenticated custody participants must confirm the challenge, and the server commits the resulting state transition atomically.

**Primary implementation surfaces:** `app/mission/[missionId].tsx`, `src/api/mission-tracking-feed.ts`, `src/api/mission-event-stream-watcher.ts`, `src/domain/mission/network-operations-queries.ts`, `src/ui/operations/DispatcherCommandCentre.tsx`.

**Acceptance:** tests cover reconnect, duplicate/out-of-order event rejection, stale fixes, missing consent, offline transitions, map-provider failure and bounds fitting. Physical-device test confirms a real authorized mission is rendered from the API.

### 2. Trust and custody

**User outcome:** every transfer has explicit participants, a verifiable challenge and an auditable record.

- Require authenticated actor and role authorization scoped to mission and leg.
- Use short-lived, single-use challenges with purpose binding (pickup, relay handover, final delivery), replay protection and idempotency.
- Require a fresh GPS fix with explicit active-mission consent, maximum 50 m reported accuracy, maximum 120 s age and a conservative 200 m waypoint boundary for pickup/final delivery. Revalidate and lock consent plus location rows during the final custody transaction.
- Require the appropriate release/receive confirmation; only then atomically transition the leg and, after every leg is delivered, the mission. Disputes and incidents remain first-class states.
- Store private evidence in governed object storage; persist opaque storage references, SHA-256 integrity metadata and content metadata only.
- Present a chronological event/evidence timeline with clear pending, confirmed, expired and disputed states.

**Primary implementation surfaces:** `src/api/custody-handlers.ts`, `src/api/postgres-custody-authorization.ts`, `src/domain/mission/custody.ts`, `src/domain/mission/handover-geofence.ts`, `src/domain/mission/postgres-execution-repository.ts`, `src/domain/mission/production-custody-crypto.ts`, `src/domain/mission/postgres-custody-evidence-queries.ts`, `app/custody/`.

**Acceptance:** negative tests prove wrong-actor, wrong-leg, expired, replayed, duplicate and conflicting confirmations fail safely. A real pickup and final handover produce durable events and evidence metadata.

### 3. Intelligent dispatch

**User outcome:** dispatchers understand why a runner is or is not eligible, and runners receive an offer they can explicitly accept or decline.

Eligibility is evaluated from verified identity, qualification, active status, capability set, vehicle class, approved jurisdictions, availability window and remaining capacity. Candidate ranking may prioritize fit and operational efficiency, but hard eligibility constraints cannot be overridden by ranking.

- Revalidate the selected runner inside the transaction immediately before offer creation.
- Keep offer creation distinct from assignment; acceptance is a separate authenticated command.
- Persist explainable reason codes, idempotency and transactional outbox events.
- Surface queue age, unassigned legs, offer expiry and priority incidents to dispatchers.

**Primary implementation surfaces:** `src/domain/mission/dispatch.ts`, `src/domain/mission/dispatch-queue-insights.ts`, `src/domain/mission/dispatcher-triage.ts`, `src/ui/operations/DispatcherCommandCentre.tsx`.

**Acceptance:** tests cover every hard eligibility constraint, stale candidate revalidation, idempotent retries, competing dispatchers, offer expiry and acceptance races. The UI explains eligibility without exposing sensitive runner data.

### 4. Operational resilience

**User outcome:** interruptions do not create duplicate actions, lose custody evidence or falsely advance a mission.

- Use durable outbox leases with fencing tokens, bounded retries, dead-letter visibility and audited replay.
- Use idempotency keys for every retryable mission command.
- Persist only approved, encrypted offline work; never bypass server authorization during replay.
- Pause location capture on session loss/background according to consent policy; preserve only encrypted pending fixes that remain authorized.
- Recover event streams using durable sequence cursors, then refresh the authoritative snapshot.
- Clearly label offline, reconnecting, stale and degraded states.

**Primary implementation surfaces:** `src/domain/mission/outbox-worker.ts`, `src/domain/mission/outbox-operations.ts`, `src/api/mission-tracking-feed.ts`, `src/mobile/runner-location-runtime.ts`, `src/api/runner-location-sync.ts`.

**Acceptance:** deterministic tests cover process interruption, token refresh, duplicate retries, stale lease workers, connectivity loss/restore, consent withdrawal and replay recovery.

### 5. Premium native experience

**User outcome:** each role has a complete, coherent workflow that feels native, fast and trustworthy.

- Requester: register/sign in, create a mission, see quote/status, follow the mission, confirm receipt and raise an issue.
- Runner: qualify/profile, set availability, review offers, accept/decline, navigate, record pickup, capture custody evidence and complete handover.
- Dispatcher: inspect queue, understand eligibility, issue offers, monitor stale location and intervene safely.
- Trust operator: triage incidents, inspect immutable event/evidence history, record resolution and preserve audit integrity.
- Localize every visible string, accessibility label, validation message and error. Test long translations and RTL where supported.
- Use a consistent Runner visual system and meaningful motion only when it communicates a real state transition.

**Acceptance:** role-by-role native Android walkthroughs, accessibility checks, locale coverage tests and physical-device verification against live services. No placeholder cards or simulated activity.

## First end-to-end mission: verification script

1. Register a real requester and authenticate through Supabase Auth.
2. Create a mission through the deployed Runner API; verify the durable mission and initial event.
3. Register/qualify a real runner and verify all eligibility attributes.
4. Create a dispatch offer, deliver it through the outbox and accept it from the runner session.
5. Explicitly enable active-mission location sharing; verify OS permission and server consent before publishing a fix.
6. Capture a fresh consented GPS fix inside the pickup boundary; complete the authenticated two-party pickup challenge and private evidence path. Verify the first leg and mission transition to custody.
7. Follow the mission on a second authorized device; verify event replay, location freshness and offline recovery.
8. Capture a fresh consented GPS fix inside the destination boundary; complete the final two-party custody challenge and evidence. Verify the final leg and mission transition to delivered only after all legs are delivered.
9. Verify final state, audit events, evidence integrity metadata and location-retention cleanup in the database.

The current native GPS adapter is foreground-only. Keep the Runner app active through pickup and delivery during the first controlled device pilot; background capture is not yet enabled and remains a separate engineering/release gate.

Capture build SHA, app version, device/OS, API deployment version, mission ID (redacted in public logs), event sequence range and test outcome. Never publish tokens, raw addresses or private evidence.

## Release and deployment gates

- PRs #127 and #128: all required CI checks green, including Super Linter, migration validation, mission tests, Node/Rust suites, Android bundle validation, native Android compilation and artifact publication. No bypass.
- Cloudflare: real production bindings, secrets and provider configuration; successful health/readiness checks and rollback path.
- Supabase: reviewed migrations, RLS verification, auth configuration and security warnings resolved or explicitly accepted.
- Android: signed artifact installs and launches on physical hardware; registration/sign-in and role flows work against the deployed API.
- Operations: the complete physical delivery script succeeds and evidence is independently inspectable.

Runner is not production-ready until the final physical journey has passed. A green build, an attractive map or a successful API health check alone is insufficient.

## Cost and safety principles

Prefer free-tier infrastructure and open standards, but respect quotas, attribution, data retention and provider terms. Avoid paid dependencies unless explicitly approved. Location sharing is purpose-limited and opt-in. Do not seed fake activity to make an empty network look active. Do not expose private coordinates, identity documents, tokens or evidence URLs.
