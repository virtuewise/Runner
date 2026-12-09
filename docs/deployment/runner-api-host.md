# Runner API host

This repository includes two deployment adapters for the same PostgreSQL-backed Runner API:

- A containerized Node.js 24 host for a conventional always-on runtime.
- A Cloudflare Workers + Hyperdrive adapter designed for a strictly zero-cost pilot on the Workers Free plan.

Both compose the same authenticated mission, dispatch, custody, incident, tracking and transactional outbox handlers. Neither creates sample missions or weakens mobile-client RLS.

For the no-payment, zero-cost pilot path, follow [Cloudflare Free API runtime](./cloudflare-free-api.md). It documents the hard CPU/request/database quotas and the manual account configuration required before deployment.

## Runtime

- Node.js 24 API and shared Fetch request handler.
- Supabase PostgreSQL with a dedicated `runner_api` login.
- Supabase Auth JWT/JWKS verification; the mobile app never receives a database password or service-role key.
- Private Supabase Realtime Broadcast through `runner_internal.publish_realtime`, which verifies the broadcast row was persisted before the outbox is acknowledged.
- Explicit OSRM-compatible routing and manifest-screening providers.
- HTTPS termination at the hosting platform or trusted database proxy.

Build the container locally:

```sh
docker build -t runner-api .
```

Run with the environment variables below. Do not put server secrets in the mobile app or source control.

## Required environment

- `DATABASE_URL`: PostgreSQL connection string using the dedicated `runner_api` login. For a conventional Node host, use a TLS-enabled Supabase connection. For Cloudflare Workers, configure the direct Supabase connection in Hyperdrive and bind it as `RUNNER_DB`; do not put the raw database URL in Worker variables.
- `SUPABASE_URL`: Supabase project HTTPS origin.
- `RUNNER_API_PUBLIC_ORIGIN`: Canonical public HTTPS origin of the Node API, without a path.
- `RUNNER_ROUTING_BASE_URL`: OpenRouteService API origin, normally `https://api.heigit.org`.
- `RUNNER_ROUTING_HEALTH_URL`: OpenRouteService Directions V2 endpoint used for an authenticated OPTIONS readiness check.
- `RUNNER_ROUTING_API_KEY`: Server-only OpenRouteService key.
- `RUNNER_MANIFEST_SCREENING_URL`: HTTPS endpoint that accepts Runner manifest-screening requests.
- `RUNNER_MANIFEST_SCREENING_HEALTH_URL`: Authenticated provider health endpoint.
- `RUNNER_MANIFEST_SCREENING_TOKEN`: Server-only bearer credential for manifest screening.
- `RUNNER_PRICING_POLICIES_JSON`: Currency-keyed, owner-approved pricing policies. The combined base, distance and handling amount must be non-zero.
- `RUNNER_PRICING_SERVICE_ACTOR_ID`: UUID for the trusted pricing service actor.

Optional Node-host settings: `HOST` (defaults to `0.0.0.0`) and `PORT` (defaults to `8080`).

## Database role

Migration `20261209212200_runner_api_runtime_role_and_realtime_publish.sql` creates `runner_api` with no password. It is a non-superuser server login with narrowly scoped public-schema DML and RLS bypass for server-enforced authorization. It has no grants to `auth`, `storage` or `vault`, and can execute only the private Realtime publishing wrapper outside the PostgREST-exposed schemas.

Set a unique password privately in Supabase before creating the runtime connection. Do not use the `postgres` login, a mobile credential or a Supabase service-role key as the Runner API database credential.

## Mobile connection

Build the mobile app with `EXPO_PUBLIC_RUNNER_API_URL` set to the public HTTPS origin for the API. This URL is public, not a secret. The mobile app continues to authenticate directly with Supabase and sends its short-lived access token to the Runner API. OpenRouteService route results require visible attribution: `© openrouteservice.org by HeiGIT | Map data © OpenStreetMap contributors`.

For the Cloudflare Free runtime, leave `EXPO_PUBLIC_RUNNER_ENABLE_EVENT_STREAMS` unset or `false`. Mobile uses durable event replay polling every 5 seconds and tracking snapshot refresh every 10 seconds; long-lived SSE is disabled to stay within the Free CPU budget.

## Fail-closed behavior

- Readiness returns unavailable if PostgreSQL or any required provider is unhealthy.
- Mission creation is denied unless manifest screening explicitly returns `approved: true`.
- Mission distance is calculated by the configured routing provider; missing coordinates or provider failures do not fall back to straight-line estimates.
- Runner roles are read only from signed Supabase `app_metadata`; signup provisions only the least-privileged `requester` role.
- Realtime outbox events are sent to private channels through a verified database wrapper. If the broadcast row is not persisted, the publisher raises an error and the outbox retries.
- The product remains payment-free. No card collection, payment processor or payout integration is enabled.

This API is not live until the database role, hosting environment, routing and manifest-screening providers, approved pricing policy and public API origin are configured and the public `/ready` endpoint passes verification. A successful container build or Worker deploy alone is not production readiness.
