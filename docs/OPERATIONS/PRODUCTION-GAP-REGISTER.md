# Runner production gap register

**Last evidence review:** 2026-12-08  
**Baseline:** main after PR #108; PR #109 auth changes are awaiting mainline integration via PR #111  
**Purpose:** distinguish code presence from tested, deployed and production-verified capability. This register is intentionally conservative.

## Status definitions

- **Implemented** — code or schema exists in the repository.
- **Tested** — automated or repeatable tests exercise the behavior.
- **Deployed** — the capability is present in the target live environment.
- **Verified** — an end-to-end production-like journey has been observed and recorded.
- **Blocked** — a dependency, provider, operational control or evidence gate remains.
- A feature is not production-complete merely because its code exists or CI is green.

## Current baseline
|  Area  |  Implemented  |  Tested  |  Deployed  |  Verified  |  Current assessment  |
| --- | --- | --- | --- | --- | --- |
|  React Native / Expo client  |  Yes  |  Bundle/typecheck CI  |  Android artifact pipeline only  |  No physical-device evidence  |  Foundation  |
|  Demo-data removal  |  Yes (PR #108)  |  PR checks passed  |  Merged to main  |  Not applicable  |  Complete code change; real product still incomplete  |
|  Supabase Auth client  |  Yes (PR #109)  |  Focused tests and CI  |  Supabase project active; mobile integration build config present  |  Real device signup/login/recovery not evidenced  |  Blocked on end-to-end  |
|  Supabase profiles  |  Yes  |  Migration validation  |  Three migrations applied; `public.profiles` and RLS observed  |  Signup/profile lifecycle not independently end-to-end verified  |  Partially deployed  |
|  Server JWT verification  |  Yes  |  JWKS/auth tests  |  API host wiring not proven deployed  |  Live token verification not evidenced  |  Blocked  |
|  Mission domain and persistence  |  Yes  |  Domain/PostgreSQL tests  |  Full operational schema not confirmed in Supabase  |  Live customer mission journey not evidenced  |  Foundation  |
|  Pricing  |  Yes, domain foundation  |  Domain tests  |  Provider/production quote path not proven  |  No live quote-to-payment journey  |  Blocked  |
|  Dispatch ranking and triage  |  Yes; Rust engine and TS insights  |  Rust/mission CI  |  Live dispatch worker not proven deployed  |  No live offer/acceptance journey  |  Foundation  |
|  Custody and evidence  |  Yes, domain foundation  |  Custody/domain tests  |  Full live custody schema/API not confirmed  |  No physical handover end-to-end evidence  |  Foundation  |
|  Incident and safety workflows  |  Yes, domain foundation  |  Domain tests  |  Live operational workflow not proven  |  No real incident drill evidence  |  Foundation  |
|  Location runtime  |  Partial  |  Runtime tests  |  Native permissions/provider configuration not fully evidenced  |  No consented live tracking end-to-end  |  Blocked  |
|  Maps and routing  |  Not complete in mobile UI  |  Not evidenced end-to-end  |  No production map/routing provider verified  |  No live route journey  |  Blocked  |
|  Notifications  |  Not complete  |  Not evidenced  |  No production push delivery verified  |  No device receipt evidence  |  Blocked  |
|  Payments and payouts  |  Not complete  |  Not evidenced end-to-end  |  No payment provider/ledger workflow verified  |  No transaction/reconciliation evidence  |  Blocked  |
|  Multilingual UX  |  Locale field only; translation system absent  |  Not evidenced  |  Not deployed as a user-facing capability  |  No language coverage verification  |  Blocked  |
|  CI / lint / Android bundle  |  Yes  |  Latest observed PR checks green  |  CI active  |  Does not prove installable production app  |  Operational  |
|  Release distribution  |  Preview release exists as draft, no assets observed  |  Bundle validation  |  No signed production APK verified  |  No installation evidence  |  Blocked  |
|  Operations / monitoring / recovery  |  Partial foundations  |  Partial tests  |  Monitoring, alerting and restore drills not evidenced  |  No incident/restore drill evidence  |  Blocked  |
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
- 2026-12-08: PR #109 merged; Supabase mobile identity foundation, server-side JWT verification, profile provisioning and offline migration validation added.
- 2026-12-08: Supabase live project inspected; `public.profiles`, owner RLS policies and three applied migrations observed.
- 2026-12-08: Latest observed PR checks included successful lint, typecheck, Android bundle, Rust, PostgreSQL/domain and offline migration validation. Supabase Preview was skipped and is not counted as deployment proof.

## Change discipline

Update this register in the same pull request that materially changes a production capability. Change a status only when its evidence requirement is met. Record the exact test, deployment or verification reference.
