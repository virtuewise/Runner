# ADR-0013: Supabase Auth for the Runner mobile identity provider

- **Status:** Accepted for integration
- **Date:** 2026-12-08
- **Decision owners:** Runner engineering
- **Scope:** Mobile identity and the verified identity boundary; mission authority remains in Runner's API.

## Context

Runner's Expo client has an authenticated API-session boundary, but no production identity provider was connected. The supplied Supabase project is `https://yqztxlfqkmchhjksbkgh.supabase.co`; its REST endpoint is `https://yqztxlfqkmchhjksbkgh.supabase.co/rest/v1/`.

## Decision

Use Supabase Auth as Runner's first mobile identity provider, subject to project configuration and end-to-end validation.

- The Expo client may use only the Supabase publishable/anon client key. A `service_role` or secret key must never be embedded in the app, committed, or exposed to a user.
- Authenticated identity comes from the verified Supabase session/JWT. The client must not accept an account identifier from a form, route parameter, or local preference.
- The Expo implementation calls Supabase Auth HTTPS endpoints directly for signup, password sign-in, refresh, logout and recovery; it does not currently add `@supabase/supabase-js`.
- Persist only the rotating refresh token with Expo SecureStore using device-only accessibility. Keep access tokens in memory; never persist passwords or the complete session payload.
- The mobile API session forwards a current access token. Runner's API remains the authorization authority for mission, dispatch, custody, eligibility and operational permissions.
- Supabase JWT `role` remains the PostgreSQL/RLS role (normally `authenticated`). Runner operational roles are read only from signed `app_metadata.runner_role`, populated through trusted administrative provisioning. Never derive operational roles from `user_metadata` or client-editable profile fields.
- Allowed operational roles are `runner`, `requester`, `dispatcher` and `trust_operator`. Missing or unknown roles fail closed.
- Client database access requires explicit Row Level Security policies and grants. Do not expose production tables until policies have been reviewed and tested.
- Sign-out stops location capture, clears the authenticated API session and terminates the Supabase session.

## Required configuration

Mobile build-time configuration:

- `EXPO_PUBLIC_SUPABASE_URL=https://yqztxlfqkmchhjksbkgh.supabase.co`
- `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=` — supply the project's publishable/anon key through protected build configuration.

Server-side verifier composition is implemented in `src/server/supabase-authentication.ts`. The `startSupabaseRunnerPostgresProcess` adapter in `src/server/supabase-runner-postgres-process.ts` wires that verifier and its issuer/audience configuration into the PostgreSQL API process.
It validates one clean Supabase project origin and derives the issuer (`{origin}/auth/v1`) and JWKS endpoint (`{origin}/auth/v1/.well-known/jwks.json`) from that origin. It requires an explicit audience and composes the remote verifier with the bearer claim validator.
The remote verifier supports RS256 and ES256/P-256 and checks that the JWT algorithm matches the trusted signing JWK.

Before deployment, operators must:

- Set `SUPABASE_URL` to the intended project origin and `AUTH_AUDIENCE` to the audience observed in a real Supabase access token (normally `authenticated`).
- Retrieve the live JWKS endpoint and confirm its key type/algorithm and the real token issuer/audience.
- Confirm key rotation behavior and run a signed-token integration test.
- Use `startSupabaseRunnerPostgresProcess` as the host composition entry point, or pass the factory's paired verifier/configuration into `startRunnerPostgresProcess`. Do not enable an unverified configuration.

The verifier factory derives the issuer and JWKS path from one origin to prevent cross-project configuration drift. The hosted project's live signing algorithm has not yet been confirmed in this integration.

## Security and privacy requirements

1. Never place a service-role/secret key in `EXPO_PUBLIC_*`, the mobile bundle, source control, issue comments or chat.
2. Treat the publishable/anon key as public client configuration, not an authorization boundary. RLS and server authorization are mandatory.
3. Validate JWT signature, issuer, audience, expiry and subject on the server. Accept only explicitly supported RS256 and ES256 algorithms; never allow an arbitrary JWT header algorithm.
4. Do not trust user-editable `user_metadata` for roles, permissions or identity. Signup creates an identity/profile only and grants no Runner operational role. A trusted operator provisions or revokes roles through the Supabase Auth Admin API from a protected server environment.
   Keep the service-role/secret credential out of the mobile app, `EXPO_PUBLIC_*` and source control. Record the operator, subject, role change and timestamp in an administrative audit trail.
5. Require explicit consent and an authenticated mission context before enabling location sharing.
6. Test cross-account isolation, expired tokens, revoked sessions, refresh, sign-out and account deletion before production approval.

## Rollout gates

- Confirm the supplied Supabase project is the intended production/staging project and enable the required Auth providers.
- Add the publishable/anon key to protected build configuration; do not commit it as a secret.
- [x] Implement a server-side Supabase verifier factory that derives issuer/JWKS from one project origin and composes the RS256/ES256 remote verifier with issuer, audience and trusted-role claim validation.
- [x] Add a tested `startSupabaseRunnerPostgresProcess` adapter that wires the verifier factory into PostgreSQL API process composition.
- [ ] Confirm the hosted project's live JWKS key type/algorithm and a real token's issuer/audience, then configure the deployed host using the adapter.
- [ ] Establish trusted administrative role provisioning and revocation. New signups must remain role-less until approved.
- Review and test all RLS policies and grants.
- Implemented in the Expo client: email/password sign-up and sign-in, secure refresh-token persistence, session restoration, sign-out, password-recovery email requests, strict callback validation, recovery-session verification and authenticated password updates.
- Still required: live publishable-key configuration, Supabase recovery redirect allow-list confirmation, hosted signing-key verification, trusted role provisioning, deployed host configuration, and Android/iOS end-to-end tests.
- Connect verified sessions to `configureExpoRunnerMobileSession`.
- Run Android and iOS device tests, including deep links, token refresh, offline recovery and sign-out.
- Update the go-live checklist only when evidence exists.

## Consequences

Supabase Auth provides a managed identity foundation while Runner retains provider-neutral mission and authorization boundaries. Mobile email/password authentication and recovery flows are implemented, and a server-side verifier composition helper exists with focused configuration tests.
The integration is not production-operational until hosted signing configuration and the redirect allow-list are verified, the helper is wired into the deployed API process, trusted roles are provisioned, the publishable key is configured in protected builds, and Android/iOS user journeys pass.
