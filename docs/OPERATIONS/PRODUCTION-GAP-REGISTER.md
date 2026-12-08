# Runner production gap register

**Last evidence review:** 2026-12-08

**Baseline:** main after PR #108, #107, #106 and #111; Supabase Auth is integrated but not yet device-verified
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
- **Supabase profiles** — Implemented: Yes; tested: Migration validation; deployed: Three migrations applied; `public.profiles` and RLS observed; verified: Signup/profile lifecycle not independently end-to-end verified; assessment: Partially deployed.
- **Server JWT verification** — Implemented: Yes; tested: JWKS/auth tests; deployed: API host wiring not proven deployed; verified: Live token verification not evidenced; assessment: Blocked.
- **Mission domain and persistence** — Implemented: Yes; tested: Domain/PostgreSQL tests; deployed: Full operational schema not confirmed in Supabase; verified: Live customer mission journey not evidenced; assessment: Foundation.
- **Pricing** — Implemented: Yes, domain foundation; tested: Domain tests; deployed: Provider/production quote path not proven; verified: No live quote-to-payment journey; assessment: Blocked.
- **Dispatch ranking and triage** — Implemented: Yes; Rust engine, privacy-aware candidate recommendations and dispatcher-selected transactional offers (PR #112); tested: Rust, PostgreSQL integration, API contract, typecheck and lint CI; deployed: Live API/dispatch worker not proven deployed; verified: No live offer/acceptance journey; assessment: Foundation.
- **Custody and evidence** — Implemented: Yes, domain foundation; tested: Custody/domain tests; deployed: Full live custody schema/API not confirmed; verified: No physical handover end-to-end evidence; assessment: Foundation.
- **Incident and safety workflows** — Implemented: Yes, domain foundation; tested: Domain tests; deployed: Live operational workflow not proven; verified: No real incident drill evidence; assessment: Foundation.
- **Location runtime** — Implemented: Partial; tested: Runtime tests; deployed: Native permissions/provider configuration not fully evidenced; verified: No consented live tracking end-to-end; assessment: Blocked.
- **Maps and routing** — Implemented: Not complete in mobile UI; tested: Not evidenced end-to-end; deployed: No production map/routing provider verified; verified: No live route journey; assessment: Blocked.
- **Notifications** — Implemented: Not complete; tested: Not evidenced; deployed: No production push delivery verified; verified: No device receipt evidence; assessment: Blocked.
- **Payments and payouts** — Implemented: Not complete; tested: Not evidenced end-to-end; deployed: No payment provider/ledger workflow verified; verified: No transaction/reconciliation evidence; assessment: Blocked.
- **Multilingual UX** — Implemented: Locale field only; translation system absent; tested: Not evidenced; deployed: Not deployed as a user-facing capability; verified: No language coverage verification; assessment: Blocked.
- **CI / lint / Android bundle** — Implemented: Yes; tested: Latest observed PR checks green; deployed: CI active; verified: Does not prove installable production app; assessment: Operational.
- **Release distribution** — Implemented: Preview release exists as draft, no assets observed; tested: Bundle validation; deployed: No signed production APK verified; verified: No installation evidence; assessment: Blocked.
- **Operations / monitoring / recovery** — Implemented: Partial foundations; tested: Partial tests; deployed: Monitoring, alerting and restore drills not evidenced; verified: No incident/restore drill evidence; assessment: Blocked.

## Live Supabase evidence snapshot

Observed against project `yqztxlfqkmchhjksbkgh` on 2026-12-08:

- Project status reported `ACTIVE_HEALTHY`, PostgreSQL 17, region `eu-central-1`.
- Three migrations were applied.
- One public application table was observed: `public.profiles`.
- Row-level security was enabled with owner-scoped SELECT, INSERT, UPDATE and DELETE policies.
- Profile timestamp trigger/function was present.
- Supabase health, security and performance assessments were reported complete with no issues.
- No Edge Functions were observed.
- This is not evidence that the full Runner mission/dispatch/custody schema is deployed.

## P0 — production transaction blockers

- [ ] Confirm hosted Supabase Auth issuer, audience, signing algorithm and JWKS behavior using a real issued access token.
- [ ] Configure and test `runner://auth/callback` and password-recovery redirects on physical Android and iOS devices.
- [ ] Deploy the API host with the Supabase verifier and production database adapter; prove readiness and authenticated health.
- [ ] Define and test trusted administrative role provisioning, rotation and revocation with an audit trail. Never trust client-editable user metadata for roles.
- [ ] Inventory repository migrations against the live Supabase schema; deploy operational tables only after migration review, backup/rollback plan and RLS tests.
- [ ] Complete customer registration → authenticated mission creation → quote → dispatch publication.
- [ ] Complete Runner onboarding/eligibility → offer delivery → accept/decline → assignment.
- [ ] Complete pickup → custody challenge/evidence → delivery confirmation with idempotency and audit events.
- [ ] Implement native map display and a verified routing provider; do not render fabricated routes or distances.
- [ ] Run physical-device acceptance tests and publish a signed installable Android build.

## P1 — operational completeness

- [ ] Consent-first location permissions, foreground/background behavior, retention and revocation.
- [ ] Push notification registration, delivery, retries and deep links.
- [ ] Payment authorization/capture, refunds, Runner earnings, payout state and reconciliation; keep payment secrets server-side.
- [ ] Trust and safety administration, incident queues and audited privileged actions.
- [ ] Monitoring, structured logs, actionable alerts, backup policy and tested restore procedure.
- [ ] Multilingual resource catalog, language selection, device-locale detection and locale-aware currency/date/number formatting.

## P2 — scale and refinement

- [ ] Load and resilience tests for API, dispatch and outbox workers.
- [ ] Dispatch optimization and network-liquidity forecasting validated against real operational data.
- [ ] Fraud/risk signals with explainable, reviewable decisions.
- [ ] Analytics and service-level reporting.
- [ ] Regional rollout and localization coverage.

## CI and merge policy

- Keep required lint, typecheck, unit/domain, PostgreSQL integration, Rust, migration and Android bundle checks enabled for pull requests.
- A skipped Supabase Preview check is not a passed deployment check. It is acceptable only when the preview environment is intentionally unavailable; the skip must remain visible and must not be used to claim deployment validation.
- Never merge with a failing required check, unresolved security finding or unreviewed destructive migration.
- A successful bundle export is not a signed APK, installation test or release.
- Every capability promoted to **Verified** must link to test output, environment, build/commit and observed result.

## Evidence log

- 2026-12-08: PR #108 merged; fabricated Johannesburg missions/rewards/decorative demo activity removed from home screen and replaced by truthful API-readiness disclosure.
- 2026-12-08: PR #109 merged to its feature branch; PR #111 subsequently integrated the Supabase mobile identity foundation, server-side JWT verification, profile provisioning and offline migration validation onto main.
- 2026-12-08: Supabase live project inspected; `public.profiles`, owner RLS policies and three applied migrations observed.
- 2026-12-08: PR #111 passed lint, typecheck, Android bundle, native Android preview packaging, Rust, PostgreSQL/domain and offline migration validation before merging. Supabase Preview was skipped and is not counted as deployment proof.
- 2026-12-08: PRs #106 and #107 merged Android preview signing, signature verification, SHA-256 checksums and native build stability. Preview signing is not production signing.

## Change discipline

Update this register in the same pull request that materially changes a production capability. Change a status only when its evidence requirement is met. Record the exact test, deployment or verification reference.
