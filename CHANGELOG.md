# Changelog

## Unreleased — Trusted role provisioning (2026-12-16)

### Provisioning tooling

- `scripts/provision-runner-role.mjs` to list, grant and revoke Runner roles with `--dry-run`/`--yes`, a self-change guard and audited writes.
- Append-only `runner_role_provisioning_audit` table (RLS, no client grants, update/delete/truncate rejected) in `database/migrations/202612160002_role_provisioning_audit.sql` and its Supabase mirror.
- `docs/OPERATIONS/ROLE-PROVISIONING.md`, offline migration checks and unit tests.

## Unreleased — Workstation deployment tooling (2026-12-16)

### Deployment

- `scripts/deploy-runner-api.mjs` deploys the Worker from a workstation (`wrangler login` or a token) with the same validation, secret upload, routing smoke test and `/ready` polling as the GitHub workflow.
- `docs/deployment/pricing-policy.example.json` pricing template, `.markdownlint.json` heading rule, unit tests and a local deployment guide.

## Unreleased — Push notifications and CI repair (2026-12-16)

### Added

- Expo push notifications: permission-gated device registration (`POST/GET /v1/push/devices`, `POST /v1/push/devices/revoke`), server-side recipient resolution from published outbox events (`runner_internal.notification_for_event`), lease-fenced delivery with capped back-off, receipt checks, disable-on-unregistered and revoke on sign-out.
- Alerts settings card on the operations screen with enable/turn-off states in all 12 locales.
- Allow-listed notification deep links (`/operations`, `/mission/<uuid>`) with cold-start tap handling and a high-importance `runner-alerts` Android channel.
- `docs/OPERATIONS/PUSH-NOTIFICATIONS.md`, OpenAPI paths, optional `RUNNER_EXPO_ACCESS_TOKEN` deploy secret, and unit/PostgreSQL integration tests.

### Fixed

- Removed a pasted duplicate style block with literal `\n` in `app/operations.tsx` that broke typecheck and the Android bundle on main.

### Dependencies

- Added `expo-notifications`.

## Unreleased — Repository trust and security documentation (2026-12-16)

### Added

- Added dynamic readme badges for CI, dependency auditing, vulnerability alerts, dependency graph status, platform version and licensing.
- Added a repository status table that links engineering claims to their GitHub Actions workflow or source-of-truth document.
- Added `SECURITY.md` with supported-branch guidance, private vulnerability reporting, disclosure expectations and report-quality requirements.

### Improved

- Reworked the documentation index with start-here navigation, evidence rules and validation coverage.
- Linked security, dependency-risk, release-readiness and operational documentation from the primary repository entry points.

## Unreleased — Operational UI & Reliability Hardening (2026-12-14)

- Added modular role-scoped operational workspaces (`RequesterWorkspace`, `RunnerWorkspace`, `DispatchWorkspace`, and `TrustWorkspace`) built with earth-and-olive `RunnerTheme` primitives, tactile press feedback, reduced-motion awareness, and semantic status badges.
- Wired real operational incident reporting (`POST /v1/incidents`) directly inside Mission Control (`app/mission/[missionId].tsx`) and live provider/database readiness diagnostics (`GET /v1/operations/provider-health`) in the Dispatch Console.
- Built a three-step guided mission creation wizard with free OpenStreetMap Nominatim place search (`src/mobile/free-geocoding.ts`), GeoJSON route connector lines on OpenFreeMap vector tiles (`GeoJSONSource` + `LineLayer`), and cross-platform web support (`app/mission/new.web.tsx` and `app/map.web.tsx`).
- Added live expiry countdowns for two-party custody challenges and Runner dispatch offers, plus inline quote cost breakdowns.
- Fixed Cloudflare Worker Hyperdrive connection lifecycle disposal (`dispose()`), `start-runner-api.mjs` missing routing key binding, mission publish leg provisioning, idempotency replay ordering, and Runner location capture foreground upload and deadlock guards.
- Resolved ESLint, TypeScript, and line-ending hygiene across test suites, workflows, and UI modules.

## 0.1.0 — Preview (2026-12-08)

### Preview Added

- Established Runner's global movement-network product positioning and clarified current product boundaries.
- Added the living operations interface foundation, including reusable motion primitives, reduced-motion support and rule-based dispatcher triage signals.
- Added a dispatcher capacity snapshot based on verified Runner profiles, active availability windows, active assignments and declared capacity.
- Formalised production language and runtime boundaries across TypeScript, Rust, PostgreSQL, Python and native mobile bridges.
- Added versioned Android preview-release automation, dependency and Rust validation, build provenance, SBOM generation and SHA-256 checksums.
- Added release and deployment governance, including environment separation, migration safety, rollback and production-readiness gates.

### Preview Validation

- Release automation builds a standalone Android preview APK from a version-matched tag and creates a draft prerelease for maintainer review.
- The preview workflow runs dependency audit, typecheck, domain tests, Expo validation and Rust formatting, linting and tests before packaging.

### Known limitations

- This is an Android preview, not a production Play Store release.
- No production hosting target, deployed backend service, production identity provider, payment provider or production routing/ETA provider is configured.
- Provider integrations, production signing, monitoring, backup/restore verification, load testing and operational launch approvals remain outstanding.
- Explainable per-leg candidate recommendations and dispatcher-confirmed offer creation are still under review in PR #105 and are not included in this release.

---

## Unreleased — Live Network Operations foundation

- Added consent-gated Runner location ingestion, authenticated consent read/enable/withdraw controls and transactional availability windows.
- Added PostgreSQL Runner availability, offer inbox, mission tracking and dispatcher queue read models.
- Added authenticated Fetch API handler factories for availability controls, offer responses, mission tracking, dispatcher operations, incident reporting, incident transitions and safety holds.
- Added transactional incident/dispute persistence, append-only incident events, trust-operator resolution and idempotent mission safety holds.
- Added location privacy, consent, authorization and read-model tests plus ADR-0008/0009.

Not a production release. Identity provider integration, mounted HTTP server, consent UX, scheduled expiry, realtime delivery, dispatcher/Runner UI, security review and UAT remain outstanding.

## Unreleased

### Baseline Added

- Expo application foundation and product/engineering baseline.
- Mission domain engine, pricing, relay candidate planner and PostgreSQL persistence foundation.
- Framework-neutral mission API for authenticated mission creation, quote, publication and authorized reads.
- End-to-end documentation lifecycle, ADRs, RFCs, security, quality and operations templates.

### Baseline Validation

- Mission domain and API tests pass in GitHub Actions.
- TypeScript typecheck passes in GitHub Actions.

### Not available yet

- Production deployment, live identity provider, dispatch workers, custody challenge service, payments, production routing and operational dashboards.

## Unreleased — Dispatch & Custody milestone

- Added dispatch-offer and two-party custody domain orchestration contracts.
- Added a PostgreSQL schema extension for offers, transactional outbox records and custody challenge metadata.
- Added focused dispatch/custody tests and a mission-engine CI workflow.
- Added operational readiness gates and ADRs for dispatch and custody.

This is not a production release: PostgreSQL adapters, offer acceptance/expiry workers, notification delivery, authentication integration and deployed infrastructure remain outstanding.

## Unreleased — PostgreSQL execution infrastructure

- Added PostgreSQL-backed dispatch and custody repository adapters.
- Added authenticated offer acceptance/decline, expiry, reassignment invalidation and dispatcher-scoped idempotency.
- Added a leased transactional outbox worker with retry and dead-letter handling.
- Added a production Web Crypto token generator and SHA-256 custody digest adapter.
- Added PostgreSQL migration and concurrency integration coverage to CI.
- Added ADR-0006/0007 and an outbox dead-letter runbook.

Not a production release. Provider wiring, production identity integration, supervised workers, load/security testing and operational UAT remain outstanding.
