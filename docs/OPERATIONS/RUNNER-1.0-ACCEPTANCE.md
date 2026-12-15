# Runner 1.0 — Real Product Acceptance & Screen Data Audit

**Status:** Release blocked. This document records repository evidence, not a claim of live deployment.
**Last reviewed:** 2026-12-15
**Release rule:** No production approval until all seven gates below have objective evidence.

## Seven release gates

- [ ] **1. Screen/data audit:** every route, displayed value, status, metric and action is traced to an authoritative source; loading, empty, stale, unauthorized and failed states are verified.
- [ ] **2. Honest status:** remove sample operational records and claims such as ACTIVE/LIVE/VERIFIED unless backed by a current authoritative service response and clearly scoped to what was checked.
- [ ] **3. Four role workflows:** requester, Runner, dispatcher and trust experiences each complete their actual role-specific workflows with role-scoped data and server-authorized mutations.
- [ ] **4. API + Supabase:** deploy the API, verify readiness and database identity, exercise migrations/RLS/role provisioning, and test the full auth/session lifecycle on devices.
- [ ] **5. GPS/maps/routing/dispatch/custody:** verify consented device telemetry, real map coordinates, provider-derived road routing, offer delivery/acceptance and two-party physical custody confirmation.
- [ ] **6. Genuine mission:** complete and record one real mission with real participants and physical devices; retain build, environment, event, consent and acceptance evidence without seeding synthetic activity.
- [ ] **7. Release approval:** only after gates 1–6 pass, approve signed Android artifacts, rollback, monitoring, privacy/safety and operational runbooks.

## Screen inventory and source trace — first pass

Static code trace only. "Code source identified" does not mean that the backend is deployed or the workflow has passed an end-to-end test.

| Route / experience | Displayed data or action | Source identified in code | Current evidence / caveat |
|---|---|---|---|
| `app/index.tsx` — home | API readiness, latency, last check | HTTPS `GET /ready`; auth state from Supabase auth runtime | Readiness proves only the configured gateway's response. It does not prove a mission workflow. Capability labels now say foundation / not verified. |
| `app/auth.tsx`, `app/auth/callback.tsx` | Sign-up, sign-in, recovery/callback | Supabase auth runtime and server-verified role claims | Real-device signup, confirmation, recovery, role provisioning and logout remain unverified. |
| `app/operations.tsx` — role router | Current identity, role workspace, refresh/error state | Authenticated operations session; role from signed-in identity | Workspace selection is role-derived, but the live API must be configured and reachable. |
| Requester workspace | Mission counts, filters, mission cards and actions | `client.listMissions()`; create/quote/publish mutations use operations API | Counts are derived from returned mission records. No records should be shown as an empty state, not seeded sample activity. |
| Runner workspace | Availability, location-sharing state, offers | `getOffers()`, `getAvailability()`, `getLocationSharing()`; server mutations for availability and offer response; native location runtime | "Active" sharing is a state indicator, not proof of a complete tracking journey. No real offer/acceptance has been evidenced. |
| Dispatcher workspace | Queue, provider health, candidates and offer actions | `getDispatcherQueue()`, `getProviderHealth()`, candidate recommendation and offer-confirm API calls | Queue and provider health require live API responses. Candidate ranking is not assignment; server must revalidate eligibility. |
| Trust workspace | Incident queue, timeline, safety holds and transitions | `getIncidentQueue()`, incident timeline and audited trust API mutations | No production incident or physical mission evidence is recorded. |
| `app/map.tsx` | Map tiles, one device GPS fix, direct distance, external street imagery | MapLibre/OpenFreeMap renderer, device location permission, OpenStreetMap/Mapillary links | A GPS fix is not continuous mission tracking. Status wording changed from "GPS TRACKING" to "GPS FIX". Direct distance is not road routing or ETA. |
| `app/mission/new.tsx` | Mission draft, geocoded place choices, quote and publish | Authenticated operations client; create, quote and publish API calls; geocoding adapter | UI flow exists; live pricing, provider approval and end-to-end publication require deployed service evidence. |
| `app/mission/[missionId].tsx` | Mission details, timeline and incident entry | Requires route-level inspection and live authenticated API trace | Not yet runtime-verified in this audit. |
| `app/custody/[missionId]/[legId].tsx` | Custody challenge and handover | Custody API/domain handlers exist in repository | Physical release/receipt by two distinct real identities has not been verified. |
| `app/outbox.tsx` | Pending event inspection/replay | Operational outbox API and privileged action path | Requires role authorization and live operational verification; not a user-facing proof of delivery. |
| `app/map.web.tsx`, `app/mission/new.web.tsx` | Web-preview fallbacks | Web-specific presentation and external map links | Not equivalent to native GPS or physical-device acceptance. |

## Known false-positive risks to prevent

- A successful `/ready` response is gateway readiness only; it is not proof of auth-to-mission, dispatch, custody or tracking.
- A device GPS fix must not be labelled continuous "tracking".
- Straight-line distance must not be displayed as a road route or ETA.
- A location-sharing toggle must not be described as proof that a mission location is reaching dispatch.
- Candidate recommendations must not be described as confirmed assignments until the server creates an offer and a Runner accepts it.
- A custody challenge is not a handover until both distinct parties confirm and the server records the transaction.
- Empty queues and zero metrics are valid real states. Do not populate them with fixtures in production.
- CI, bundle export, API contract tests and isolated PostgreSQL tests are not production deployment or physical-device evidence.

## Current blockers already recorded by the production gap register

The repository's production gap register records no verified genuine mission, no physical-device mission journey, and no verified deployed Runner API at the time of its evidence snapshot. The zero-cost deployment path still requires account configuration, database role/Hyperdrive credentials and provider configuration. Supabase Preview remains intentionally skipped to avoid unapproved paid compute; offline and isolated CI checks do not substitute for live Supabase verification.

## Evidence required for each verified capability

Record the Git commit and Android build, environment, service endpoint, authenticated role, test participant/device, timestamp, expected and observed result, relevant server/audit event IDs, and failure/recovery result. Never store secrets or unnecessary personal data in this record.

## Immediate implementation sequence

1. Finish route-by-route value/action tracing, including the mission detail, custody and outbox screens, and remove any remaining unsupported live/active/sample claims.
2. Review and redesign each of the four role workspaces around the verified API read models and mutation lifecycle; explicitly represent loading, empty, stale, error and permission-denied states.
3. Deploy and verify the zero-cost API/Supabase path with real configuration and health checks.
4. Run auth, mission, dispatch, GPS, routing and custody acceptance on physical devices.
5. Record the first genuine mission and only then consider a release candidate.

## Second-pass route audit — mission, custody and outbox

| Route | Authoritative reads / writes | Findings and changes |
|---|---|---|
| `app/mission/[missionId].tsx` | `getMissionTracking(missionId)`, `getMissionEvents(missionId, afterSequence)`, optional authenticated event stream, `reportIncident()` | Map points are built from the server mission snapshot and only unexpired consented leg locations. The drawn line is a straight GeoJSON connector, not a road route. Direct km is explicitly labelled DIRECT. The screen previously called a successful polling snapshot "LIVE SYNC" and the page a "LIVE PROJECTION"; labels now say "SERVER SYNCED" and "SERVER SNAPSHOT". The feed now publishes each successful snapshot read so last-sync time and expiring location projections can refresh even when mission version/events are unchanged. |
| `app/custody/[missionId]/[legId].tsx` | `issueCustodyChallenge()`, `confirmCustodyChallenge()` | Short-lived challenge issuance and independent authenticated confirmation are API-backed; token is held in memory and cleared at expiry. A local success message is only shown after the API returns. The second participant must authenticate separately and submit the challenge ID/token. UI does not independently prove that the people are physically co-located; this requires real-world acceptance protocol and audit evidence. Server-side participant, role, leg, purpose and two-party checks remain mandatory. |
| `app/outbox.tsx` | `getOutboxOperations()`, `replayOutboxDeadLetter()` | Initial zero metrics were fabricated defaults before the first successful read, and an empty recovery queue could appear before the request completed. Metrics now remain absent until an authoritative response; "queue clear" appears only after a successful read; failures clear stale values and display the API error. Session label changed from "CONNECTED" to "SESSION READY" and is not styled as a live service indicator. |
| `app/operations.tsx` | Role-specific read models: requester missions; Runner offers/availability/location-sharing; dispatch queue/provider health; trust incident queue. Server mutations cover quote/publish, offer response, availability, dispatch offer, incident transition and safety holds. | Header no longer calls an authenticated client "LIVE SESSION"; it says "API SESSION READY". Workspace navigation is scoped to the single role claim returned by authenticated identity metadata, instead of presenting all four roles to every signed-in user. The server remains the authorization boundary. |

### Role-workspace data contracts

- **Requester:** mission list and mission state from `listMissions()`; no local sample mission/count source identified in the workspace.
- **Runner:** offer inbox, availability windows and location-sharing state from authenticated operations reads; location sharing also requires the native location runtime and consent.
- **Dispatcher:** queue and provider health from separate API reads; candidate recommendations include an explicit straight-line-only disclaimer; creating an offer is not assignment until accepted.
- **Trust:** incidents and timeline from API reads; transitions, holds and releases are server mutations with expected versions and idempotency keys.

The four workspaces are already backed by API client calls in code. This audit does not certify their API deployment, real database contents, role grants or device-level completion. No real mission evidence is available from static repository inspection.
