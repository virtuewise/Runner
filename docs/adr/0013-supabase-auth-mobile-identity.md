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
- Authenticated user identity must come from the verified Supabase session/JWT. The client must not accept an account identifier supplied by a form, route parameter, or local preference.
- The current Expo implementation calls Supabase Auth HTTPS endpoints directly (signup, password grant, refresh-token grant and logout); it does not yet add `@supabase/supabase-js`.
- Persist only the rotating refresh token with Expo SecureStore using device-only accessibility. Keep the access token in memory and refresh it before expiry. Never persist passwords or the complete session payload.
- The mobile API session must forward a current access token from this identity boundary; the Runner API remains the authorization authority.
- The Runner API remains authoritative for mission, dispatch, custody, eligibility and operational authorization. Supabase Auth establishes identity; it does not grant operational roles by itself.
- Supabase JWT `role` remains `authenticated` for PostgreSQL/RLS. Runner operational roles are read only from the signed `app_metadata.runner_role` claim, populated through trusted administrative provisioning. The API must never derive operational roles from `user_metadata` or a client-editable profile field.
- Allowed `app_metadata.runner_role` values are `runner`, `requester`, `dispatcher` and `trust_operator`; missing or unknown values fail closed.
- Database access from clients must be protected by explicit Row Level Security policies. No production table should be exposed to the public client until its policies and grants have been reviewed and tested.
- Sign-out must stop location capture, revoke queued location state as required by the existing runtime contract, clear the authenticated API session, and terminate the Supabase session.

## Required configuration

Mobile build-time configuration:

- `EXPO_PUBLIC_SUPABASE_URL=https://yqztxlfqkmchhjksbkgh.supabase.co`
- `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=` — supply the project's publishable/anon key through the protected build configuration.

Server-side configuration must be established separately after verifying the project's JWT signing configuration:

- JWT issuer and audience expected by the Runner API.
- JWKS URL or the supported Supabase signing-key verification mechanism. The Runner remote JWKS verifier supports RS256 and ES256 (P-256); the live project's configured signing algorithm must be confirmed before enabling API authentication.
- Allowed algorithms and key-rotation behavior.
- Server-side role/claim mapping: `app_metadata.runner_role` is the only Supabase operational-role source accepted by the Runner API.

Do not infer or hardcode these values without checking the live Supabase project settings and Runner API verifier contract.

## Security and privacy requirements

1. Never place a service-role/secret key in `EXPO_PUBLIC_*`, the mobile bundle, source control, issue comments or chat.
2. Treat the publishable/anon key as public; it is not an authorization boundary. RLS and server authorization are mandatory.
3. Validate JWT signature, issuer, audience, expiry and subject on the server. Accept only the signing algorithms explicitly supported by the verifier (RS256 and ES256); never trust the token header to select an arbitrary algorithm.
4. Do not trust user-editable `user_metadata` for roles, permissions or account identity. Assign `app_metadata.runner_role` only through a trusted administrative workflow.
5. Require explicit consent and an authenticated mission context before enabling location sharing.
6. Test cross-account isolation, expired tokens, revoked sessions, refresh, sign-out and account deletion flows before production approval.

## Rollout gates

- Confirm the supplied Supabase project is the intended production/staging project and enable the required Auth providers.
- Add the publishable/anon key to protected build configuration; do not commit it as a secret.
- Configure and test server-side JWT verification and role mapping. The verifier must preserve Supabase's top-level PostgreSQL `role=authenticated` claim and resolve Runner roles from signed `app_metadata.runner_role`. Confirm the project's live signing algorithm and JWKS endpoint before rollout.
- Review and test all RLS policies and grants.
- Implemented in the Expo client: email/password sign-up, email/password sign-in, secure refresh-token persistence, refresh-token session restoration, and sign-out that clears local credentials even when remote revocation is unavailable.
- Still required: password recovery/deep-link completion, live publishable-key configuration, server-side JWT verifier wiring, and Android/iOS end-to-end tests.
- Connect verified sessions to `configureExpoRunnerMobileSession`.
- Run Android and iOS device tests, including deep links, token refresh, offline recovery and sign-out.
- Update the go-live checklist only when evidence exists.

## Consequences

Supabase Auth provides a managed identity foundation while Runner retains its provider-neutral mission and authorization boundaries. The mobile authentication screens and basic Auth REST lifecycle are implemented, but the integration is not production-operational until the publishable key, password recovery, server-side JWT verification, role provisioning, and device-level user journeys are configured and tested.
