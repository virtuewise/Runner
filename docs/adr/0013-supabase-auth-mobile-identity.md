# ADR-0013: Supabase Auth for the Runner mobile identity provider

- **Status:** Accepted for integration
- **Date:** 2026-12-08
- **Decision owners:** Runner engineering
- **Scope:** Mobile identity and the verified identity boundary; not a decision to move mission authority into Supabase client-side tables.

## Context

Runner's Expo client has an authenticated API-session boundary, but no production identity provider is currently connected. The Supabase project supplied for this integration is:

`https://yqztxlfqkmchhjksbkgh.supabase.co`

The project REST endpoint is `https://yqztxlfqkmchhjksbkgh.supabase.co/rest/v1/`; the project origin above is the value used by Supabase client configuration.

## Decision

Use Supabase Auth as the first mobile identity provider, subject to successful project configuration and end-to-end validation.

- The Expo client may use only the Supabase publishable/anon client key.
- A Supabase `service_role` or secret key must never be embedded in the app, committed to the repository, or exposed to a user.
- Authenticated user identity must come from the verified Supabase session/JWT. The client must not accept an account identifier supplied by a form, route
  parameter, or local preference.
- The current Expo implementation calls Supabase Auth HTTPS endpoints directly (signup, password grant, refresh-token grant and logout); it does not yet add
`@supabase/supabase-js`.
- Persist only the rotating refresh token with Expo SecureStore using device-only accessibility. Keep the access token in memory and refresh it before expiry.
  Never persist passwords or the complete session payload.
- The mobile API session must forward a current access token from this identity boundary; the Runner API remains the authorization authority.
- The Runner API remains authoritative for mission, dispatch, custody, eligibility and operational authorization. Supabase Auth establishes identity; it does
not grant operational roles by itself.
- Supabase JWT `role` remains `authenticated` for PostgreSQL/RLS. Runner operational roles are read only from the signed `app_metadata.runner_role` claim,
  populated through trusted administrative provisioning. The API must never derive operational roles from `user_metadata` or a client-editable profile field.
- Allowed `app_metadata.runner_role` values are `runner`, `requester`, `dispatcher` and `trust_operator`; missing or unknown values fail closed.
- Database access from clients must be protected by explicit Row Level Security policies. No production table should be exposed to the public client until its
  policies and grants have been reviewed and tested.
- Sign-out must stop location capture, revoke queued location state as required by the existing runtime contract, clear the authenticated API session, and
  terminate the Supabase session.

## Required configuration

Mobile build-time configuration:

- `EXPO_PUBLIC_SUPABASE_URL=https://yqztxlfqkmchhjksbkgh.supabase.co`
- `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=` — supply the project's publishable/anon key through the protected build configuration.

Server-side verifier composition is implemented in `src/server/supabase-authentication.ts`. The `startSupabaseRunnerPostgresProcess` adapter in
`src/server/supabase-runner-postgres-process.ts` now wires that verifier and its matching issuer/audience configuration directly into the PostgreSQL API
  process. It validates one clean Supabase project origin and derives the issuer (`{origin}/auth/v1`) and JWKS endpoint (`{origin}/auth/v1/.well-known/jwks.json`)
  from that same origin. It requires an explicit audience and composes the existing remote verifier with the bearer claim validator. The remote verifier accepts
only RS256 and ES256/P-256 and checks that the JWT algorithm matches the trusted signing JWK.

Before enabling this in a deployed API process, operators must:
- Set `SUPABASE_URL` to the intended project origin and `AUTH_AUDIENCE` to the audience observed in a real Supabase access token (normally `authenticated`).
- Retrieve the live JWKS endpoint and confirm the published key type/algorithm and token issuer/audience from an actual non-production session.
- Confirm key rotation behavior against the hosted project and run a signed-token integration test.
- Use `startSupabaseRunnerPostgresProcess` as the host composition entry point, or pass the factory's paired verifier/configuration into
`startRunnerPostgresProcess`; do not silently enable an unverified configuration.

The verifier factory derives the issuer and JWKS path from one origin to prevent cross-project configuration drift. The hosted project's live signing algorithm
has not yet been confirmed in this integration session.

## Security and privacy requirements

1. Never place a service-role/secret key in `EXPO_PUBLIC_*`, the mobile bundle, source control, issue comments or chat.
2. Treat the publishable/anon key as public; it is not an authorization boundary. RLS and server authorization are mandatory.
3. Validate JWT signature, issuer, audience, expiry and subject on the server. Accept only the signing algorithms explicitly supported by the verifier (RS256
and ES256); never trust the token header to select an arbitrary algorithm.
4. Do not trust user-editable `user_metadata` for roles, permissions or account identity. Assign `app_metadata.runner_role` only through a trusted
administrative workflow. Signup creates an identity/profile only and grants no Runner operational role. A trusted operator must provision or revoke roles using
the Supabase Auth Admin API from a protected server environment; the service-role/secret credential must never enter the mobile app, `EXPO_PUBLIC_*`, or source
control. Record the operator, subject, role change and timestamp in the administrative audit trail.
5. Require explicit consent and an authenticated mission context before enabling location sharing.
6. Test cross-account isolation, expired tokens, revoked sessions, refresh, sign-out and account deletion flows before production approval.

## Rollout gates

- Confirm the supplied Supabase project is the intended production/staging project and enable the required Auth providers.
- Add the publishable/anon key to protected build configuration; do not commit it as a secret.
- [x] Implement a server-side Supabase verifier factory that derives issuer/JWKS from one project origin and composes the RS256/ES256 remote verifier with
  issuer, audience and trusted-role claim validation.
- [x] Add a tested `startSupabaseRunnerPostgresProcess` adapter that wires the verifier factory into the PostgreSQL API process composition.
- [ ] Confirm the hosted project's live JWKS key type/algorithm and a real token's issuer/audience, then configure the deployed host using the adapter.
- [ ] Establish trusted administrative role provisioning and revocation. New signups must remain role-less until approved.
- Review and test all RLS policies and grants.
- Implemented in the Expo client: email/password sign-up, email/password sign-in, secure refresh-token persistence, refresh-token session restoration, sign-out,
  password-recovery email requests, strict callback validation, recovery-session verification and authenticated password updates.
- Still required: live publishable-key configuration, Supabase recovery redirect allow-list confirmation, hosted signing-key verification, trusted role
provisioning, deployed host configuration, and Android/iOS end-to-end tests.
- Connect verified sessions to `configureExpoRunnerMobileSession`.
- Run Android and iOS device tests, including deep links, token refresh, offline recovery and sign-out.
- Update the go-live checklist only when evidence exists.

## Consequences

Supabase Auth provides a managed identity foundation while Runner retains its provider-neutral mission and authorization boundaries. Mobile email/password
authentication and recovery flows are implemented, and a server-side verifier composition helper now exists with focused configuration tests. The integration is
not production-operational until the hosted signing configuration and redirect allow-list are verified, the helper is wired into the deployed API process,
  trusted roles are provisioned, the publishable key is configured in protected builds, and Android/iOS user journeys pass.
