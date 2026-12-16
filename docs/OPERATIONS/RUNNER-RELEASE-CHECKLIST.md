# Runner release checklist

**Release candidate:** `v0.1.0-rc.1`
**Source commit:** `6321b3f9f2fe7f62cef5bf2ffda7baddb97ba29a`
**Application version:** `0.1.0`
**Release posture:** Release candidate only. Production approval is blocked until the remaining hosted Supabase, authenticated-device, iOS, and genuine-mission gates are complete.

## Release decision

- [x] Source commit is identified and reproducible.
- [x] Working tree is clean before release tagging.
- [x] Android native build completed successfully in GitHub Actions.
- [x] Android preview was compiled, signed, verified, and published by CI.
- [x] Android bundle validation passed.
- [x] Mission Engine CI passed: 383 tests passed, 0 failed, 0 skipped.
- [x] Node.js CI passed, including Expo Doctor and application typecheck.
- [x] Rust Engine, CodeQL, lint, documentation, and dependency checks passed.
- [ ] Hosted Supabase Data API exposes `public` as the default schema.
- [ ] Authenticated profile and role-request REST access has been tested with two real test identities.
- [ ] Supabase migration execution and production database identity are verified.
- [ ] iOS CI builds a signed artifact on macOS/Xcode.
- [ ] Four role workflows are completed with live server data.
- [ ] Native GPS, consent, dispatch, routing, custody, and recovery are verified on physical devices.
- [ ] One genuine mission is completed and its evidence is retained.
- [ ] Production approval is signed by the release owner.

## Source and artifact controls

- [ ] Confirm the exact source SHA used for every artifact.
- [ ] Confirm the release tag points to the reviewed source commit.
- [ ] Record Android artifact name, SHA-256, CI run URL, build timestamp, and signing identity.
- [ ] Store the release manifest without secrets or unnecessary personal data.
- [ ] Confirm no `.env`, service-role key, database password, JWT secret, or private token is tracked.
- [ ] Confirm the mobile bundle contains only the public Supabase URL and publishable key.
- [ ] Confirm release notes identify known limitations and rollback steps.

## Supabase and database security gates

### Data API configuration

- [ ] In Supabase Dashboard, confirm Data API is enabled.
- [ ] Add `public` to the Data API exposed schemas.
- [ ] Make `public` the first/default exposed schema, or configure the hosted PostgREST default accordingly.
- [ ] Apply [the public-schema SQL operator script](./SUPABASE-DATA-API-PUBLIC-SCHEMA.sql) with an owner/admin database role.
- [ ] If the hosted project rejects the `ALTER ROLE authenticator` fallback, rely on the Dashboard schema configuration and record that result.
- [ ] Run the script verification queries and retain the results in the release evidence.
- [ ] Reload PostgREST configuration and schema cache.
- [ ] Confirm `/rest/v1/profiles` no longer returns `PGRST205` after the schema configuration is applied.

### Grants and RLS

- [x] `public.profiles` has RLS enabled.
- [x] Profiles grant `select`, `insert`, `update`, and `delete` only to `authenticated`.
- [x] Profile policies bind every operation to `auth.uid() = id`.
- [x] `public.runner_role_requests` has RLS enabled.
- [x] Role-request grants are limited to authenticated `select`, `insert`, and `update`.
- [x] Role-request policies bind rows to `auth.uid() = user_id`.
- [x] New role requests can only be inserted as `pending`.
- [x] Users can only update their own requests to `pending` or `withdrawn`.
- [x] Operational and location tables revoke direct `anon` and `authenticated` table access.
- [x] Default privileges for operational tables and sequences are revoked from direct Data API roles.
- [x] Security-definer functions use a pinned `search_path` and have no public execute grant where required.
- [x] Private avatar bucket policies bind object paths to the authenticated user folder.
- [ ] Query production grants and `relrowsecurity` directly with an owner/admin connection.
- [ ] Verify no unexpected policy, grant, function execute privilege, or exposed schema exists.

### Authenticated ownership tests

Use two disposable, confirmed test identities. Do not use production users.

- [ ] User A can read only User A's profile.
- [ ] User A cannot read User B's profile.
- [ ] User A can update only User A's profile.
- [ ] User A cannot update User B's profile.
- [ ] User A can read only User A's role request.
- [ ] User A cannot insert a role request for User B.
- [ ] User A cannot approve, decline, or assign an operational role through the client.
- [ ] User A cannot read or mutate operational/location tables directly through Supabase Data API.
- [ ] Avatar upload, signed URL, update, and delete remain folder-bound to the authenticated user.
- [ ] Sign-out invalidates the session used in the test.
- [ ] Delete the disposable test identities and associated storage objects after evidence capture.

## Authentication and authorization

- [ ] Confirm email confirmation, sign-in, sign-out, refresh, recovery, and password update.
- [ ] Confirm expired and revoked sessions fail closed.
- [ ] Confirm operational roles come only from trusted `raw_app_meta_data`.
- [ ] Confirm registration agenda is stored as a role request, not as authorization.
- [ ] Confirm a new account starts with the least-privileged requester role.
- [ ] Confirm role switching requires server approval and condition checks.
- [ ] Confirm every API route rejects unauthenticated requests.
- [ ] Confirm every privileged route rejects the wrong operational role.
- [ ] Confirm path identifiers and body identifiers cannot conflict.
- [ ] Confirm idempotency keys remain stable across uncertain retries.

## Runner application validation

### Requester

- [ ] Create a mission with validated addresses, coordinates, weight, currency, and idempotency key.
- [ ] Quote and publish the mission through the deployed API.
- [ ] Confirm empty, loading, error, stale, and unauthorized states.
- [ ] Confirm mission counts describe only the returned authoritative set.

### Runner

- [ ] Read assigned work and offer inbox from the deployed API.
- [ ] Confirm availability windows are bounded and identity-scoped.
- [ ] Grant OS location permission explicitly.
- [ ] Enable server location consent only after OS permission.
- [ ] Capture a fresh accurate GPS fix during an active mission.
- [ ] Confirm withdrawal stops capture and clears queued coordinates.
- [ ] Confirm inaccurate, stale, and out-of-order fixes are rejected or removed safely.
- [ ] Accept an offer with the authenticated Runner identity.

### Dispatcher

- [ ] Read the consent-filtered, freshness-filtered dispatcher queue.
- [ ] Confirm stale or non-consented coordinates are not exposed.
- [ ] Read provider health and distinguish readiness from availability.
- [ ] Request candidate recommendations for an eligible leg.
- [ ] Issue an offer with an idempotency key.
- [ ] Confirm an offer is not treated as an assignment until accepted.
- [ ] Verify global tracking authorization is limited to dispatcher and trust roles.

### Trust

- [ ] Read incident queue and authorized timelines.
- [ ] Transition incidents with expected versions and idempotency keys.
- [ ] Place and release safety holds with required evidence.
- [ ] Confirm requester, Runner, and dispatcher roles cannot perform trust-only mutations.

## Custody, routing, and mission evidence

- [ ] Verify routing uses the configured provider and records provider-derived distance.
- [ ] Verify map straight-line distance is not represented as road distance or ETA.
- [ ] Issue a pickup custody challenge only to the assigned Runner at the correct waypoint.
- [ ] Confirm pickup with a second authenticated participant.
- [ ] Verify relay handover requires consecutive assigned legs and distinct identities.
- [ ] Verify final delivery uses the destination geofence and fresh GPS evidence.
- [ ] Confirm terminal missions reject further custody actions.
- [ ] Record mission ID, event IDs, participant roles, device IDs, timestamps, consent state, and recovery outcomes.
- [ ] Retain only the minimum personal data needed for operational evidence.

## Native and web release validation

### Android

- [x] Expo Doctor passes 20/20 checks.
- [x] Expo prebuild generates Android without warnings.
- [x] MapLibre Android Gradle module is present.
- [x] Android CI compiles, signs, verifies, and publishes the preview artifact.
- [ ] Install the signed artifact on a physical device.
- [ ] Test GPS permission, background/foreground transitions, camera/map performance, avatar picker, secure storage, and offline recovery.

### iOS

- [x] Expo prebuild generates iOS without warnings in the sandbox.
- [x] MapLibre iOS podspec is present.
- [ ] Add or enable a macOS/Xcode iOS CI workflow.
- [ ] Install the signed build on a physical iPhone.
- [ ] Test location permissions, avatar picker, secure storage, map rendering, offline recovery, and session restoration.

### Web

- [ ] Verify web fallback routes render without native-only assumptions.
- [ ] Verify web map links are labeled as external coordinate views, not native tracking.
- [ ] Verify authentication callback, session restoration, and sign-out.
- [ ] Verify the web build contains no seeded operational records.

## Operations and rollback

- [ ] Configure production API origin and verify HTTPS enforcement.
- [ ] Configure provider credentials through the deployment secret manager.
- [ ] Configure database connection with the dedicated Runner API login.
- [ ] Confirm readiness, liveness, provider health, and database identity.
- [ ] Configure structured logs, alerting, error tracking, and retention limits.
- [ ] Configure rate limits and request body limits.
- [ ] Publish privacy, location-consent, safety, and support contacts.
- [ ] Prepare a rollback to the previous Android artifact and previous API revision.
- [ ] Verify database migrations are forward-compatible and checksummed.
- [ ] Confirm rollback does not delete mission, custody, incident, or audit evidence.
- [ ] Run the incident response and security contact drill.

## Required release evidence

For each completed gate, record:

- Commit SHA and release tag
- CI workflow and run URL
- Artifact name and checksum
- Environment and service endpoint
- Authenticated role and disposable test identity label
- Device model and OS version
- UTC timestamp
- Expected result and observed result
- Mission, event, custody, incident, or audit identifiers
- Failure and recovery result

Never store passwords, access tokens, service-role keys, database URLs with credentials, raw GPS trails, or unnecessary personal data in the evidence.

## Current audit result

The repository is suitable for an Android release candidate. CI is green for the tagged source commit, and the Android artifact pipeline passed. Production approval remains blocked by the hosted Supabase Data API schema configuration, authenticated owner-scope tests, iOS CI/device evidence, deployment/provider verification, physical custody verification, and a genuine mission record.
