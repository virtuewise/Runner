# Runner API host

This repository now includes a containerized Node.js host for the existing PostgreSQL-backed Runner API. The host composes the existing authenticated mission, dispatch, custody, incident, tracking and outbox handlers; it does not create sample missions or weaken operational RLS.

## Runtime

- Node.js 24
- Supabase PostgreSQL over TLS
- Supabase Auth JWT/JWKS verification
- Supabase Realtime private Broadcast via `realtime.send(..., true)`
- Explicit OSRM-compatible routing and manifest-screening providers
- HTTPS termination at the hosting platform

Build locally:

```sh
docker build -t runner-api .
```

Run with the environment variables below. Do not put server secrets in the mobile app or source control.

## Required environment

- `DATABASE_URL`: Supabase PostgreSQL connection string; use the Supavisor pooler connection string. The host enforces TLS, so remove any `sslmode` query parameter from the URL.
- `SUPABASE_URL`: Supabase project HTTPS origin.
- `RUNNER_API_PUBLIC_ORIGIN`: Canonical public HTTPS origin of this API, without a path.
- `RUNNER_ROUTING_BASE_URL`: HTTPS origin of an OSRM-compatible routing service.
- `RUNNER_ROUTING_HEALTH_URL`: Provider health endpoint used by readiness checks.
- `RUNNER_MANIFEST_SCREENING_URL`: HTTPS endpoint that accepts Runner manifest screening requests.
- `RUNNER_MANIFEST_SCREENING_HEALTH_URL`: Authenticated provider health endpoint.
- `RUNNER_MANIFEST_SCREENING_TOKEN`: Server-only bearer credential for manifest screening.
- `RUNNER_PRICING_POLICIES_JSON`: Currency-keyed JSON pricing policies.
- `RUNNER_PRICING_SERVICE_ACTOR_ID`: UUID for the trusted pricing service actor.

Optional: `HOST` (defaults to `0.0.0.0`) and `PORT` (defaults to `8080`).

Example pricing shape (replace values with an approved commercial policy):

```json
{
  "ZAR": {
    "version": "za-policy-1",
    "currency": "ZAR",
    "baseMinor": 0,
    "perKilometreMinor": 0,
    "handlingMinor": 0,
    "platformFeeBasisPoints": 0,
    "runnerShareBasisPoints": 0,
    "quoteValidityMinutes": 15
  }
}
```

The example is a schema illustration only, not a live price recommendation. Do not deploy zero-valued policies for real customer work.

## Mobile connection

Build the mobile app with `EXPO_PUBLIC_RUNNER_API_URL` set to the public HTTPS origin for the API. This is a public URL, not a secret. The mobile app continues to authenticate directly with Supabase and sends its short-lived access token to the Runner API.

## Fail-closed behavior

- Readiness returns unavailable if PostgreSQL or any required provider is unhealthy.
- Mission creation is denied unless manifest screening explicitly returns `approved: true`.
- Mission distance is calculated by the configured routing provider; missing coordinates or provider failures do not fall back to straight-line estimates.
- Runner roles are read only from signed Supabase `app_metadata`; the signup path provisions only the least-privileged `requester` role.
- Realtime outbox events are sent to private channels and include the durable outbox message ID so consumers can deduplicate at-least-once delivery.

This host is deployable, but it is not live until the required provider endpoints, pricing policy, database connection and hosting environment are configured and the public `/ready` endpoint passes verification.
