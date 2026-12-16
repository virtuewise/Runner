# Runner production gap register

**Last evidence review:** 2026-12-16

**Baseline:** main includes PR #136 (operations syntax/CI repair) and Dependabot PR #134 (MapLibre update). PR #137 is open with push notifications, trusted role provisioning, workstation deployment tooling and an additional operational ACL hardening migration under review.

**Purpose:** distinguish code presence from tested, deployed and production-verified capability. This register is intentionally conservative.

## Status definitions

- **Implemented** — code or schema exists in the repository.
- **Tested** — automated or repeatable tests exercise the behavior.
- **Deployed** — the capability is present in the target live environment.
- **Verified** — an end-to-end production-like journey has been observed and recorded.
- **Blocked** — a dependency, provider, operational control or evidence gate remains.
- A feature is not production-complete merely because its code exists or CI is green.

## Current live evidence snapshot

Observed against Supabase project `yqztxlfqkmchhjksbkgh` on 2026-12-16:

- Project is `ACTIVE_HEALTHY`, PostgreSQL 17, region `eu-central-1`.
- 20 migrations and 21 public tables are present. RLS is enabled on all 21 tables.
- The live ACL audit found explicit `anon` and `authenticated` grants on 17 operational tables. Those tables currently have no client policies, so RLS denies row access, but the grants violate the intended least-privilege boundary. PR #137 adds a corrective migration that revokes these grants and hardens default privileges for both `postgres` and `supabase_admin`; it has not yet been applied to production.
- Direct authenticated-user policies are limited to owner-scoped `profiles` and `runner_role_requests` policies. Operational mission, dispatch, location, custody, push and audit data is intended to pass through the trusted Runner API.
- One Auth user and one profile exist. There are zero missions and zero custody handovers; no real mission or physical custody journey has been evidenced.
- No Supabase Edge Functions are deployed. Push notification tables and recipient-resolution migrations are present in the live migration history, but there is no deployed Runner API/Worker to deliver notifications.
- No production Runner API endpoint has been deployed or verified. Cloudflare Workers/Hyperdrive deployment tooling exists in the repository, but account configuration and a successful public readiness check remain outstanding.
- No public tables are added to the `supabase_realtime` publication. Private Realtime Broadcast code is not evidence of a complete device-to-device live tracking journey.
- The project is a live backend, not proof that a real mission has occurred.

## Capability assessment

- **Native Android client** — Implemented: Expo/React Native native project; tested: typecheck and Android bundle pass on PR #128; native Gradle compilation is still in progress; deployed: preview artifact pipeline; verified: no physical-device installation or acceptance evidence; assessment: Foundation.
- **Supabase Auth** — Implemented: native signup, sign-in, password recovery, secure refresh-token storage and server-side JWT/JWKS verification; tested: automated auth and API tests; deployed: Supabase project active; verified: real-device signup, confirmation, recovery and login not evidenced; assessment: Partially deployed, end-to-end blocked.
- **Authentication-to-operations handoff** — Implemented: PR #125 now requires a valid API origin and installed authenticated operations session before workspace redirect; tested: pending CI on PR #125; deployed: not merged; verified: not yet; assessment: In review.
- **Profiles and roles** — Implemented: profile provisioning, server-verified `app_metadata`
  roles and trusted provisioning script with append-only audit; tested: automated role-domain
  and PostgreSQL checks; deployed: profile, role-request and role-audit schema; verified: no
  real operator role grant/revocation and no physical-device onboarding evidence; assessment:
  Partially deployed. Runner, dispatcher and trust roles must be provisioned by trusted
  administration, never by client-selected metadata.
- **Mission domain and persistence** — Implemented: mission lifecycle, transactional repositories, idempotency and event model; tested: domain and PostgreSQL integration CI; deployed: 18-table operational schema; verified: no real mission records or end-to-end journey; assessment: Foundation.
- **Pricing** — Implemented: quote and policy engine; tested: domain tests; deployed: no production pricing policy configured; verified: no approved live quote; assessment: Blocked.
- **Dispatch** — Implemented: eligibility-first candidate recommendations and dispatcher-confirmed offers; tested: Rust, PostgreSQL and API contract CI; deployed: no live API/worker; verified: no offer-to-acceptance journey; assessment: Foundation.
- **Custody and evidence** — Implemented: challenge, two-party confirmation and evidence domain; tested: domain and PostgreSQL tests; deployed: operational tables present; verified: no physical pickup, transfer or delivery handover; assessment: Foundation.
- **Location sharing** — Implemented: consent-aware native location runtime and server persistence; tested: runtime tests; deployed: no live API; verified: no fresh consented device location in a mission; assessment: Blocked.
- **Maps** — Implemented: native MapLibre view with real map tiles, mission-coordinate pins and explicit location permission; tested: build/config validation; deployed: map client code; verified: no complete real mission map journey; assessment: Partial. The current map intentionally does not claim road geometry or ETA.
- **Routing** — Implemented: authenticated OpenRouteService Directions V2 adapter and deployment-time route smoke test; tested: provider tests and Worker integration CI; deployed: no production key configured; verified: no live mission route; assessment: Blocked pending free-plan key and deployment.
- **Manifest screening** — Implemented: fail-closed adapter; tested: adapter tests; deployed: no screening provider configured; verified: no approved live manifest; assessment: Blocked.
- **Notifications and live events** — Implemented: transactional outbox, private Realtime
  Broadcast persistence-verification wrapper, and Expo push (permission-gated registration,
  server-side recipient resolution, lease-fenced retries, receipt checks and allow-listed deep
  links). Tested: automated unit and PostgreSQL migration checks; a regression fix now prevents
  project-level Expo credential errors from disabling individual devices; deployed: push
  migrations and recipient trigger are present in the live migration history, but no Runner
  API/Worker is deployed; verified: no device notification journey; assessment: Blocked pending
  deployment, EAS project ID and physical-device verification. See `PUSH-NOTIFICATIONS.md`.
- **Multilingual UX** — Implemented: 12 locale identifiers, language negotiation, persisted
  language selection and 114 shared translation keys in each of 12 locales; tested: locale
  negotiation and locale dictionary checks; deployed: language foundation in the app; verified:
  not every requester, runner, dispatch and trust screen, validation message, accessibility
  label and error is localized; assessment: Partial, not complete.
- **Payments** — Intentionally disabled by explicit product decision. No payment provider, card collection or payout workflow is enabled. Do not add payment dependencies without a separate explicit decision.
- **API runtime** — Implemented: Node.js 24 API container plus Cloudflare Workers/Hyperdrive adapter and guarded manual deploy workflow.
  Tested on PR #127: Worker bundle dry-run, typecheck, API container, OpenAPI, PostgreSQL integration and offline migration validation are required CI gates; deployed: no Worker; verified: public `/ready` has not passed. Assessment: Blocked pending account, database role and real provider configuration.
- **Android release pipeline** — Implemented: PR #124 merged a clean native build, APK alignment, signature verification and artifact publication; tested: latest merged-branch Android build succeeded; deployed: preview artifact available from CI; verified: device installation not tested. Persistent production signing requires protected keystore secrets before a tagged release.
- **Operations, monitoring and recovery** — Implemented: partial health/readiness, structured errors, outbox retry and location-retention foundations; tested: automated tests; deployed: API runtime not live; verified: no production alert, incident or restore drill; assessment: Blocked.

## P0 — production transaction blockers

- [ ] Configure Cloudflare Workers Free and Hyperdrive, then deploy the guarded Worker runtime. Keep free-tier request/CPU/database limits explicit and fail closed at quota.
- [ ] Apply the `runner_api` role and verified Realtime publisher migration; set its password privately and configure Hyperdrive with that login. Keep all database and provider secrets server-side.
- [ ] Create the free OpenRouteService key and configure the real manifest-screening endpoint/token plus a non-zero, owner-approved pricing policy. The API must remain not-ready until every required provider passes health checks.
- [ ] Set `EXPO_PUBLIC_RUNNER_API_URL` to the deployed Worker origin, rebuild Android and prove the public `/ready` endpoint is healthy from a device.
- [ ] Verify signup, email confirmation, sign-in, refresh, password recovery and logout on a physical Android device.
- [~] Trusted role provisioning with audit evidence — implemented as `scripts/provision-runner-role.mjs` plus the append-only `runner_role_provisioning_audit` table; verified on a disposable identity (grant, revoke, client access refused). Pending: grant and revoke a real operator account. See `ROLE-PROVISIONING.md`. Do not allow self-promotion to Runner, dispatcher or trust roles.
- [ ] Complete requester signup → authenticated mission draft → server quote → manifest approval → dispatch publication.
- [ ] Complete Runner eligibility → offer delivery → accept/decline → assignment.
- [ ] Complete pickup → two-party custody challenge/evidence → delivery confirmation, with idempotency and audit events.
- [ ] Complete a real, consented location-sharing and map-tracking journey. Do not draw a fabricated road route or display an unverified ETA.
- [ ] Record the first genuine mission only after the participants, item, route, consent and physical handover are real. Never seed demo records to satisfy this gate.

## P1 — operational completeness

- [ ] Complete translations for every requester, runner, dispatch and trust screen, including validation, errors, accessibility labels and status text across all 12 locales.
- [ ] Consent-first foreground/background location behavior, retention and revocation on physical devices.
- [~] Push notification registration, delivery, retries and deep links — implemented in code with automated tests; pending: apply push migrations, set `expo.extra.eas.projectId` (EAS init), deploy the Worker with optional `RUNNER_EXPO_ACCESS_TOKEN`, and verify on a physical device.
- [ ] Trust and safety administration, incident queues and audited privileged actions.
- [ ] Monitoring, structured logs, actionable alerts, backup policy and tested restore procedure.
- [ ] Privacy, legal, item restrictions, insurance, support, claims and emergency processes approved for the launch geography.
- [ ] Persistent Android signing identity configured through protected GitHub Actions secrets, backed up offline and verified with a tagged release.

## P2 — scale and refinement

- [ ] Load and resilience tests for API, dispatch and outbox workers.
- [ ] Dispatch optimization and network-liquidity forecasting validated against real operational data.
- [ ] Fraud/risk signals with explainable, reviewable decisions.
- [ ] Analytics and service-level reporting.
- [ ] Regional rollout and localization quality review.

## CI and merge policy

- Keep required lint, typecheck, unit/domain, PostgreSQL integration, Rust, migration and Android native checks enabled for pull requests.
- The Supabase Preview integration check remains skipped because no preview branch environment is provisioned. Creating a Supabase branch can incur hourly compute, so it is intentionally not created under the zero-cost constraint. Offline migration validation and isolated PostgreSQL integration tests are separate passing checks; neither is a live Supabase deployment.
- Never merge with a failing required check, unresolved security finding or unreviewed destructive migration.
- A successful bundle export is not a signed APK, installation test or release.
- Every capability promoted to **Verified** must link to test output, environment, build/commit and observed result.

## Evidence log

- 2026-12-09: PR #124 merged as `699765a34295a1ddd43e620df8bb471ee99951f7`; persistent Android release workflow, signing verification and operational documentation added.
- 2026-12-09: Android native preview build on PR #124 completed compilation, signing, verification and artifact upload successfully.
- 2026-12-09: Supabase live audit observed 18 public tables, RLS enabled on all 18, 15 migrations, one Auth user/profile, zero mission or custody activity, and zero deployed Edge Functions.
- 2026-12-09: PR #125 added strict API-origin validation and stopped identity-only sessions from being treated as operational sessions; CI is in progress.
- 2026-12-10: PR #127 adds a Cloudflare Workers/Hyperdrive adapter, a 10 ms CPU-bounded Free-plan deployment workflow, polling-based tracking, a dedicated `runner_api` role, verified private Realtime publishing and authenticated OpenRouteService routing; none of these changes is deployed yet.
- 2026-12-10: PR #128 embeds a MapLibre mission map with pickup, destination and the latest server-confirmed consented runner location. It does not claim turn-by-turn route geometry or ETA.
- 2026-12-16: Main CI red from a pasted style block in `app/operations.tsx` (commit `8647949`) was fixed on PR #136. Expo push notifications, role-aware recipient resolution, the delivery worker, the alerts settings card and 12-locale strings were added; unit tests pass locally and PostgreSQL integration runs in CI. No device notification journey has been verified.
- 2026-12-16: Role provisioning tooling and the append-only audit table were verified against the live project with a disposable identity. Push migrations were applied to the live project; the API runtime itself is still not deployed.

## Change discipline

Update this register in the same pull request that materially changes a production capability. Change a status only when its evidence requirement is met. Record the exact test, deployment or verification reference.
