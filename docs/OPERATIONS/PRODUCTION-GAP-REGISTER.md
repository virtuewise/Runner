# Runner production gap register

**Last evidence review:** 2026-12-09

**Baseline:** main after PR #119 and #121; Auth, API-host, maps and requester workflow foundations are integrated
**Purpose:** distinguish code presence from tested, deployed and production-verified capability. This register is intentionally conservative.

## Status definitions

- **Implemented** — code or schema exists in the repository.
- **Tested** — automated or repeatable tests exercise the behavior.
- **Deployed** — the capability is present in the target live environment.
- **Verified** — an end-to-end production-like journey has been observed and recorded.
- **Blocked** — a dependency, provider, operational control or evidence gate remains.
- A feature is not production-complete merely because its code exists or CI is green.

## Current baseline

- **React Native / Expo client** — Implemented: Yes; tested: Bundle/typecheck CI; deployed: Android artifact pipeline only; verified: No physical-device evidence; assessment: Foundation.
- **Demo-data removal** — Implemented: Yes (PR #108); tested: PR checks passed; deployed: Merged to main; verified: Not applicable; assessment: Complete code change; real product still incomplete.
- **Supabase Auth client** — Implemented: Yes (PR #109, integrated by PR #111); tested: Focused tests and CI; deployed: Supabase project active; mobile integration build config present; verified: Real device signup/login/recovery not evidenced; assessment: Blocked on end-to-end.
- **Supabase profiles and operational schema** — Implemented: Yes; tested: Migration validation and PostgreSQL integration; deployed: 15 migrations and 18 public tables observed; verified: No live customer journey; assessment: Deployed schema, unverified operations.
- **Server JWT verification** — Implemented: Yes; tested: JWKS/auth tests; deployed: API host wiring not proven deployed; verified: Live token verification not evidenced; assessment: Blocked.
- **Mission domain and persistence** — Implemented: Yes; tested: Domain/PostgreSQL tests; deployed: Operational tables are live; verified: No live customer mission journey; assessment: Foundation.
- **Pricing** — Implemented: Yes, domain foundation; tested: Domain tests; deployed: Provider/production quote path not proven; verified: No live quote-to-payment journey; assessment: Blocked.
- **Dispatch ranking and triage** — Implemented: Yes; Rust engine, privacy-aware candidate recommendations and dispatcher-selected transactional offers (PR #112); tested: Rust, PostgreSQL integration, API contract, typecheck and lint CI; deployed: Live API/dispatch worker not proven deployed; verified: No live offer/acceptance journey; assessment: Foundation.
- **Custody and evidence** — Implemented: Yes, domain foundation; tested: Custody/domain tests; deployed: Full live custody schema/API not confirmed; verified: No physical handover end-to-end evidence; assessment: Foundation.
- **Incident and safety workflows** — Implemented: Yes, domain foundation; tested: Domain tests; deployed: Live operational workflow not proven; verified: No real incident drill evidence; assessment: Foundation.
- **Location runtime** — Implemented: Partial; tested: Runtime tests; deployed: Native permissions/provider configuration not fully evidenced; verified: No consented live tracking end-to-end; assessment: Blocked.
- **Maps and routing** — Implemented: Native MapLibre maps with OpenFreeMap style (PR #119); tested: CI and native build; deployed: Mobile code integrated; verified: No route calculation or physical-device evidence; assessment: Mapping foundation.
- **Notifications** — Implemented: Not complete; tested: Not evidenced; deployed: No production push delivery verified; verified: No device receipt evidence; assessment: Blocked.
- **Payments and payouts** — Implemented: Not complete; tested: Not evidenced end-to-end; deployed: No payment provider/ledger workflow verified; verified: No transaction/reconciliation evidence; assessment: Blocked.
- **Multilingual UX** — Implemented: 12 locale identifiers, labels, negotiation, persistence and initial home/auth translations; tested: Locale tests; deployed: Client foundation; verified: Mission and operations screens remain English; assessment: Partial.
- **CI / lint / Android bundle** — Implemented: Yes; tested: Latest observed PR checks green; deployed: CI active; verified: Does not prove installable production app; assessment: Operational.
- **Release distribution** — Implemented: Signed Android preview pipeline; tested: Signature verification and SHA-256 checks; deployed: Latest main native build is running; verified: No physical installation evidence; assessment: Preview only.
- **Operations / monitoring / recovery** — Implemented: Partial foundations; tested: Partial tests; deployed: Monitoring, alerting and restore drills not evidenced; verified: No incident/restore drill evidence; assessment: Blocked.

## Live Supabase evidence snapshot

Observed against project `yqztxlfqkmchhjksbkgh` on 2026-12-08:

- Project status: `ACTIVE_HEALTHY`; PostgreSQL 17.12; region `eu-central-1`.
- 15 migrations and 18 public tables are observed, including 17 operational tables.
- All observed public tables have RLS enabled. Operational tables have no client policies and no `anon` or `authenticated` table grants; the API remains the trusted access path.
- `public.profiles` retains four owner-scoped policies. One user and one profile are present.
- Operational row counts are zero for missions, legs, offers, handovers, evidence, incidents and outbox messages.
- Seven foreign-key indices were added in migration `20261209075849_runner_operational_foreign_key_indexes` and verified in `pg_indexes`.
- The latest performance advisor no longer reports unindexed foreign keys. Unused-index notices are expected before operational traffic exists.
- The security advisor warns that leaked-password protection is disabled; 17 no-policy notices are the intentional deny-by-default operational posture.
- Supabase workflow logs exposed migration drift: remote versions `20261208211700` and `20261208211735` were renamed in Git. PR #122 restores the original filenames.

## P0 — production transaction blockers

- [ ] Confirm hosted Supabase Auth issuer, audience, signing algorithm and JWKS behavior using a real issued access token.
- [ ] Configure and test `runner://auth/callback` and password-recovery redirects on physical Android and iOS devices.
- [ ] Deploy the API host with the Supabase verifier and production database adapter; prove readiness and authenticated health.
- [ ] Define and test trusted administrative role provisioning, rotation and revocation with an audit trail. Never trust client-editable user metadata for roles.
- [x] Inventory repository migrations against the live Supabase schema and deploy the operational schema with deny-by-default RLS. PR #122 restores migration-history filenames and records the additional index migration.
- [ ] Verify the merged requester signup → mission draft → server quote → publish workflow against the live API and record a real mission.
- [ ] Complete Runner onboarding/eligibility → offer delivery → accept/decline → assignment.
- [ ] Complete pickup → custody challenge/evidence → delivery confirmation with idempotency and audit events.
- [ ] Configure a verified routing provider and test real route calculations. Do not render fabricated routes or distances.
- [ ] Run physical-device acceptance tests and publish a signed installable Android build.

## P1 — operational completeness

- [ ] Consent-first location permissions, foreground/background behavior, retention and revocation.
- [ ] Push notification registration, delivery, retries and deep links.
- [ ] Payment authorization/capture, refunds, Runner earnings, payout state and reconciliation; keep payment secrets server-side.
- [ ] Trust and safety administration, incident queues and audited privileged actions.
- [ ] Monitoring, structured logs, actionable alerts, backup policy and tested restore procedure.
- [ ] Extend the existing 12-locale catalog across mission creation, runner operations, dispatch and trust workflows; add locale-aware formatting.

## P2 — scale and refinement

- [ ] Load and resilience tests for API, dispatch and outbox workers.
- [ ] Dispatch optimization and network-liquidity forecasting validated against real operational data.
- [ ] Fraud/risk signals with explainable, reviewable decisions.
- [ ] Analytics and service-level reporting.
- [ ] Regional rollout and localization coverage.

## CI and merge policy

- Keep required lint, typecheck, unit/domain, PostgreSQL integration, Rust, migration and Android bundle checks enabled for pull requests.
- A skipped Supabase Preview check is not a passed deployment check. The main deployment check previously failed because two applied migration versions were renamed in Git; PR #122 restores them.
- Never merge with a failing required check, unresolved security finding or unreviewed destructive migration.
- A successful bundle export is not a signed APK, installation test or release.
- Every capability promoted to **Verified** must link to test output, environment, build/commit and observed result.

## Evidence log

- 2026-12-08: PR #108 merged; fabricated Johannesburg missions/rewards/decorative demo activity removed from home screen and replaced by truthful API-readiness disclosure.
- 2026-12-08: PR #109 merged to its feature branch; PR #111 subsequently integrated the Supabase mobile identity foundation, server-side JWT verification, profile provisioning and offline migration validation onto main.
- 2026-12-08: Supabase live project inspected; `public.profiles`, owner RLS policies and three applied migrations observed.
- 2026-12-08: PR #111 passed lint, typecheck, Android bundle, native Android preview packaging, Rust, PostgreSQL/domain and offline migration validation before merging. Supabase Preview was skipped and is not counted as deployment proof.
- 2026-12-08: PRs #106 and #107 merged Android preview signing, signature verification, SHA-256 checksums and native build stability. Preview signing is not production signing.
- 2026-12-09: PR #119 merged native MapLibre maps; PR #121 merged requester mission creation, server quote and publication workflow.
- 2026-12-09: Live Supabase audit confirmed 15 migrations, 18 public tables, deny-by-default operational RLS and zero operational records.
- 2026-12-09: Seven foreign-key indices were applied and verified. PR #122 mirrors the migration and restores two original applied migration filenames after Supabase reported migration-history drift.

## Change discipline

Update this register in the same pull request that materially changes a production capability. Change a status only when its evidence requirement is met. Record the exact test, deployment or verification reference.
