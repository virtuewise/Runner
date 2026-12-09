# Runner production gap register

**Last evidence review:** 2026-12-09

**Baseline:** main after PR #119 (native maps) and PR #121 (requester
mission workflow). Supabase Auth, the authenticated API host foundation,
operational schema and production gap register are also integrated.

**Purpose:** distinguish code presence from tested, deployed and
production-verified capability. This register is intentionally conservative.

## Status definitions

- **Implemented** — code or schema exists in the repository.
- **Tested** — automated or repeatable tests exercise the behavior.
- **Deployed** — the capability is present in the target live environment.
- **Verified** — an end-to-end production-like journey has been observed
  and recorded.
- **Blocked** — a dependency, provider, operational control or evidence gate
  remains.
- A feature is not production-complete merely because its code exists or CI
  is green.

## Current baseline

- **Mobile client:** Expo / React Native foundation is integrated. Typecheck,
  lint, bundle and native Android packaging have CI coverage. Physical-device
  acceptance remains outstanding.
- **Demo-data removal:** PR #108 removed fabricated missions, rewards and
  decorative activity. This code change is complete.
- **Supabase Auth:** mobile signup, signin, session restoration, refresh-token
  storage, signout and recovery flows are integrated. Real-device callback,
  recovery and hosted-token acceptance tests remain outstanding.
- **Trusted roles:** new identities receive the least-privileged
  `requester` role in signed `app_metadata`. The live project currently
  reports one requester identity. Privileged role assignment, rotation and
  revocation still need an audited operator workflow.
- **Profiles:** `public.profiles` is live with owner-scoped RLS policies.
  The live project currently reports one profile.
- **Operational schema:** 15 Supabase migrations are applied. The live
  public schema contains the mission, leg, runner, dispatch, custody,
  incident, evidence, idempotency and outbox tables.
- **Operational data:** live counts are zero for missions, mission legs,
  dispatch offers, custody handovers, custody evidence, incidents and outbox
  messages. No fabricated operational records were found.
- **Operational access control:** RLS is enabled on all observed public
  operational tables. They have no client policies and no `anon` or
  `authenticated` table grants. The trusted database roles are
  `postgres` and `service_role`. This is intentional deny-by-default
  access; the Runner API must remain the only operational access path.
- **API host:** a containerized authenticated Node.js API host is integrated.
  Its container build passes CI. A live public host and successful
  `/ready` verification have not been evidenced.
- **Mission creation:** PR #121 adds requester-only native mission intake,
  MapLibre pin selection, idempotent draft creation, server-generated quote
  requests and explicit publication with optimistic concurrency. The mobile
  workflow is merged; a live customer journey is not yet verified.
- **Screening and pricing:** the API fails closed unless server-side manifest
  screening and approved pricing policy dependencies are configured. Live
  provider endpoints and a production commercial policy are not verified.
- **Dispatch:** explainable candidate recommendations and dispatcher-selected
  offers are implemented and tested. Live offer delivery, runner acceptance
  and assignment are not verified.
- **Maps:** PR #119 adds native MapLibre maps using the OpenFreeMap Liberty
  style and consent-based one-time foreground location. Routing, geocoding
  and live route calculations are not verified.
- **Custody and evidence:** domain, API and database foundations are present.
  No physical handover or private evidence-storage journey is verified.
- **Incidents and safety:** domain, API and database foundations are present.
  No live incident drill or operator acceptance is recorded.
- **Notifications:** production push registration, delivery, retry and
  device-receipt evidence are not present.
- **Payments:** payment collection and payouts are intentionally out of scope.
  Do not add payment providers or payment charges without explicit approval.
- **Multilingual UX:** 12 locale identifiers and labels, locale negotiation,
  persisted language selection and initial home/auth translations are
  integrated. Mission creation and the operational workspace still contain
  hardcoded English; complete translation coverage and locale-aware formatting
  remain outstanding.
- **Release distribution:** Android preview signing and signature verification
  are integrated. A signed production identity and physical installation
  evidence remain outstanding.
- **Operations:** provider health, readiness, outbox and database foundations
  exist. Monitoring, alerting, backups and restore drills are not verified.

## Live Supabase evidence snapshot

Observed against project `yqztxlfqkmchhjksbkgh` on 2026-12-09:

- Project status: `ACTIVE_HEALTHY`.
- PostgreSQL: 17.12, region `eu-central-1`.
- Applied migrations: 15.
- Public application tables: 18, including `profiles` and 17 operational
  tables.
- RLS is enabled on all observed public tables.
- Operational tables have zero policies and no `anon` or
  `authenticated` table grants. Their access remains restricted to the
  trusted server database roles.
- `profiles` retains four owner-scoped policies.
- Trusted role audit: one user with `app_metadata.runner_role = requester`.
- Operational row counts are zero. No mission, offer, custody, incident or
  outbox records were present.
- Seven missing foreign-key indexes were added by migration
  `20261209075849_runner_operational_foreign_key_indexes` and verified
  against `pg_indexes`.
- The latest performance advisor no longer reports unindexed foreign keys.
  Unused-index notices are expected while operational tables have no traffic.
- The security advisor reports an informational no-policy finding for the
  intentionally private operational tables and warns that leaked-password
  protection is disabled. The latter remains a security hardening task.
- The Supabase GitHub App reported migration drift on the main push after
  PR #121. Logs identify two applied remote versions whose files had been
  renamed in Git: `20261208211700` and `20261208211735`. This PR restores
  those exact filenames so the remote history and repository can reconcile.

## P0 — production transaction blockers

- [ ] Verify hosted Supabase issuer, audience, signing algorithm and JWKS
  behavior with a real issued access token.
- [ ] Test `runner://auth/callback`, signup, signin and password recovery
  on physical Android and iOS devices.
- [ ] Deploy the API host with the trusted database connection and required
  provider configuration. Verify authenticated health and public `/ready`.
- [ ] Implement audited privileged role assignment, rotation and revocation.
  Never trust client-editable user metadata for authorization.
- [ ] Configure and verify manifest screening, routing and approved pricing.
  Keep mission creation fail-closed until these dependencies are healthy.
- [ ] Complete requester signup → mission draft → quote → publish against
  the live API and record the resulting real mission.
- [ ] Complete runner eligibility → offer delivery → accept/decline →
  assignment using real authenticated accounts.
- [ ] Complete pickup → custody challenge → private evidence verification →
  delivery confirmation with idempotency and audit events.
- [ ] Run physical-device acceptance tests and verify installation of the
  latest signed Android preview.

## P1 — operational completeness

- [ ] Complete consent-first location permissions, retention, revocation
  and any future background-location policy.
- [ ] Implement push registration, delivery, retries and deep links.
- [ ] Complete trust and safety administration with audited privileged actions.
- [ ] Implement monitoring, structured logs, actionable alerts, backup policy
  and a tested restore procedure.
- [ ] Extend the existing translation catalog across mission creation,
  runner operations, dispatch and trust workflows.
- [ ] Add locale-aware currency, date and number formatting, and verify
  language coverage on real devices.
- [ ] Enable leaked-password protection in Supabase Auth and re-run security
  advisors.

## P2 — scale and refinement

- [ ] Load and resilience tests for API, dispatch and outbox workers.
- [ ] Dispatch optimization and network-liquidity forecasting validated
  against real operational data.
- [ ] Fraud and risk signals with explainable, reviewable decisions.
- [ ] Analytics and service-level reporting.
- [ ] Regional rollout and localization coverage.

## CI and merge policy

- Keep required lint, typecheck, unit/domain, PostgreSQL integration, Rust,
  migration, API-container and Android build checks enabled for pull requests.
- A skipped Supabase Preview check is not a passed deployment check. A failed
  Supabase App check on main must be investigated and cannot be reported green.
- Never merge with a failing required check, unresolved security finding or
  unreviewed destructive migration.
- A successful bundle export is not a signed APK, installation test or
  production release.
- Every capability promoted to **Verified** must link to test output,
  environment, build/commit and observed result.

## Evidence log

- 2026-12-08: PR #108 removed fabricated home-screen operations.
- 2026-12-08: PR #111 integrated Supabase Auth and server JWT verification
  foundations onto main.
- 2026-12-08: PRs #106 and #107 integrated Android preview signing,
  signature verification, checksums and native build stability.
- 2026-12-08: PR #118 integrated the authenticated API-host container.
- 2026-12-09: PR #119 integrated native MapLibre maps.
- 2026-12-09: PR #121 integrated requester mission creation, quote and
  publication workflow. Typecheck, lint, Rust, PostgreSQL/domain,
  API-container and Android bundle checks passed.
- 2026-12-09: live Supabase inspection confirmed 15 applied migrations,
  operational tables, deny-by-default RLS and zero operational records.
- 2026-12-09: seven operational foreign-key indexes were applied to the
  live database and verified. The migration is mirrored in this PR.
- 2026-12-09: Supabase workflow logs identified migration filename drift for
  versions `20261208211700` and `20261208211735`. PR #122 restores both
  applied filenames and mirrors the live foreign-key index migration.

## Change discipline

Update this register in the same pull request that materially changes a
production capability. Change a status only when its evidence requirement
is met. Record the exact test, deployment or verification reference.
