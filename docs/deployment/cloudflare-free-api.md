# Cloudflare Free Runner API runtime

## Purpose and boundary

This is the zero-cost pilot deployment target for the existing Runner Node/PostgreSQL API. It keeps the existing Supabase project and PostgreSQL schema; it does not replace Supabase Auth or move mission data to a second database.

- Cloudflare Worker: stateless HTTP/API execution.
- Cloudflare Hyperdrive: managed connection pooling to the existing Supabase PostgreSQL database.
- Supabase Auth: identity issuer and JWKS verification.
- Supabase PostgreSQL: mission, dispatch, custody, location, audit and outbox persistence.
- Worker Cron: bounded outbox retry and expired-location retention.
- No payment provider, paid routing subscription or paid hosting plan is enabled by this design.

This is a constrained pilot runtime, not a claim of unlimited production capacity. The Worker is deliberately configured for the Workers Free plan and must not be moved to a paid plan without an explicit product decision.

## Hard free-tier limits

Current Cloudflare documentation lists these Workers Free limits:

- 100,000 HTTP requests per day.
- 10 ms CPU time per HTTP request and per Cron invocation.
- 128 MB memory.
- 5 Cron triggers per account.

Hyperdrive is included in Workers Free with 100,000 database statements per day. Exceeding a Free-plan limit causes further operations of that type to fail until the daily reset; this design has no paid fallback.

Consequences for Runner:

- Long-lived Server-Sent Events are disabled on this runtime. The mobile build defaults to durable event replay polling every 5 seconds and tracking snapshot refresh every 10 seconds.
- The API flushes a small outbox batch after write requests; a one-minute Cron is the recovery path and also purges expired location records.
- A single active mission is the intended first pilot workload. Track actual CPU and Hyperdrive statement consumption before increasing concurrency.
- If a request exceeds 10 ms CPU or a daily quota is reached, the API fails closed. Do not switch the Cloudflare account to Paid to make the error disappear.

## Database credential

Migration `20261209212200_runner_api_runtime_role_and_realtime_publish.sql` creates the dedicated `runner_api` login and the private `runner_internal.publish_realtime` function.

The role:

- Is not a superuser.
- Has `BYPASSRLS` because operational tables intentionally have no direct mobile-client policies; the API enforces verified JWT roles and mission-level authorization.
- Has SELECT/INSERT/UPDATE/DELETE on the public operational tables and USAGE/SELECT on their sequences.
- Has no grants to `auth`, `storage` or `vault`.
- Can execute only the private broadcast wrapper in `runner_internal`; it cannot read or write `realtime.messages` directly.
- Has no password set by the migration.

Before creating Hyperdrive, set a strong unique password privately in the Supabase SQL editor or trusted database console:

```sql
ALTER ROLE runner_api WITH PASSWORD '<generate a unique random password in your password manager>';
```

Never send the password, database URL or Cloudflare API token in chat, source code, issue comments or build logs.

Create the Hyperdrive configuration using the **Direct connection** details from the Supabase dashboard, with username `runner_api`, the password you set privately, database `postgres`, and the project database host/port. Do not use the pooled Supavisor connection string: Hyperdrive supplies the pooling layer.

## Realtime delivery integrity

Supabase's built-in `realtime.send` implementation catches some insert errors internally and emits a warning instead of propagating an exception. The previous API publisher could therefore acknowledge an outbox message even when no broadcast row had been persisted.

The private `runner_internal.publish_realtime` SECURITY DEFINER wrapper calls the Supabase function and then verifies the expected private broadcast row exists. If it does not, the wrapper raises an error so the outbox can retry. The wrapper uses a fixed search path, is not in PostgREST-exposed schemas, and is executable only by `runner_api`.

## Cloudflare setup

1. Use a Cloudflare account on the **Workers Free** plan. Keep the plan free; do not enable paid overages.
2. Apply the Runner API role/realtime migration to the existing Supabase project.
3. Set the `runner_api` password privately as described above.
4. In Cloudflare Dashboard → Hyperdrive, create a configuration with the direct Supabase connection string for `runner_api`. Copy the resulting Hyperdrive configuration ID.
5. In GitHub repository Settings → Secrets and variables → Actions, add these repository variables:

   - `CLOUDFLARE_ACCOUNT_ID`
   - `CLOUDFLARE_HYPERDRIVE_ID`
   - `SUPABASE_URL`
   - `RUNNER_ROUTING_BASE_URL`
   - `RUNNER_ROUTING_HEALTH_URL`
   - `RUNNER_MANIFEST_SCREENING_URL`
   - `RUNNER_MANIFEST_SCREENING_HEALTH_URL`

6. Add these GitHub Actions secrets:

   - `CLOUDFLARE_API_TOKEN` — Worker Scripts: Edit, Account Settings: Read and Hyperdrive: Read.
   - `RUNNER_ROUTING_API_KEY` — free OpenRouteService key.
   - `RUNNER_MANIFEST_SCREENING_TOKEN`
   - `RUNNER_PRICING_POLICIES_JSON`
   - `RUNNER_PRICING_SERVICE_ACTOR_ID`
   - `RUNNER_EXPO_ACCESS_TOKEN` — optional; required only when Expo access-token security is enabled for push.

7. Create a free [OpenRouteService account](https://account.heigit.org/) and obtain a free Standard-plan API key from its [plans page](https://openrouteservice.org/plans/).

   Configure these endpoints:

   - `RUNNER_ROUTING_BASE_URL=https://api.heigit.org`
   - `RUNNER_ROUTING_HEALTH_URL=https://api.heigit.org/openrouteservice/v2/directions/driving-car`

   The runtime health probe uses an OPTIONS preflight only. The deployment workflow separately makes one authenticated Directions V2 route request to verify the key and actual routing response.

   Actual mission route requests count against the free quota. The free plan is limited (currently 2,000 directions/day and 40/minute), has no production SLA, and must not be treated as unlimited capacity.

   Review the provider terms before commercial scale and preserve the required attribution. Also configure a real manifest-screening service; do not point production at a placeholder screening endpoint. The workflow fails closed if providers, pricing, Supabase Auth or the database binding are missing or unhealthy.

8. Run the manual GitHub Actions workflow **Deploy Runner API to Cloudflare Workers**. It builds and deploys the Worker, then checks both `/health` and `/ready`. A successful deploy with a failing `/ready` check is not production-ready.
9. Copy the deployed `workers.dev` origin into the GitHub repository variable `EXPO_PUBLIC_RUNNER_API_URL`. The Worker checks that its database session is authenticated as `runner_api`; a Hyperdrive configuration using `postgres` will fail readiness.
10. Keep `EXPO_PUBLIC_RUNNER_ENABLE_EVENT_STREAMS` unset or `false` for the Free runtime. Mission tracking uses bounded snapshot polling instead of a persistent SSE connection on this plan. Build the native Android app again so the API origin is embedded in the app.
11. Verify signup/sign-in, authenticated API readiness, mission draft, quote, publish, dispatch offer, runner acceptance, location consent, pickup custody and delivery custody on real devices before recording a genuine mission.

### Deploy from your own workstation

`scripts/deploy-runner-api.mjs` performs the same steps as the GitHub workflow without repository secrets. Use it when you prefer not to paste tokens into GitHub.

1. Run `npx wrangler@4.172.1 login` once and pick the account. Alternatively set `CLOUDFLARE_API_TOKEN` in your local `.env`.
2. Fill the deployment names from `.env.example` in the git-ignored `.env`: account ID, Hyperdrive ID, Supabase URL, OpenRouteService endpoints and key, the real manifest-screening URL, health URL and token, and the pricing policy.
3. Start from `docs/deployment/pricing-policy.example.json`, replace the numbers with owner-approved amounts and set `RUNNER_PRICING_POLICIES_JSON` to the compact JSON on one line.
4. Generate the trusted pricing actor UUID with `node -e "console.log(crypto.randomUUID())"` and set `RUNNER_PRICING_SERVICE_ACTOR_ID`.
5. Preview without deploying: `node --env-file-if-exists=.env scripts/deploy-runner-api.mjs --check`.
6. Deploy: `node --env-file-if-exists=.env scripts/deploy-runner-api.mjs`. The script creates the Worker, uploads the protected secrets, redeploys, runs one authenticated OpenRouteService route request and polls `/health` and `/ready`. Temporary `wrangler.generated.jsonc` and `.cloudflare-secrets.json` files are git-ignored and deleted afterwards, including on failure.

## Required runtime configuration

The Worker expects:

- `RUNNER_DB` — Hyperdrive binding, not a raw database URL in Worker variables.
- `SUPABASE_URL` — clean HTTPS origin for Auth/JWKS.
- `RUNNER_ROUTING_BASE_URL` and `RUNNER_ROUTING_HEALTH_URL` — OpenRouteService API origin and Directions V2 endpoint.
- `RUNNER_ROUTING_API_KEY` — server-only free-plan key for authenticated route requests.
- `RUNNER_MANIFEST_SCREENING_URL`, `RUNNER_MANIFEST_SCREENING_HEALTH_URL` and `RUNNER_MANIFEST_SCREENING_TOKEN` — real fail-closed screening provider.
- `RUNNER_PRICING_POLICIES_JSON` — owner-approved, non-zero quote policy.
- `RUNNER_PRICING_SERVICE_ACTOR_ID` — trusted service actor UUID.
- `RUNNER_EXPO_ACCESS_TOKEN` — optional server-only Expo access token for the Push API. Push delivery is driven by the Worker cron maintenance pass in batches of 10 to stay within the Free CPU budget; receipts are checked on later passes.

OpenRouteService results require attribution in the app: `© openrouteservice.org by HeiGIT | Map data © OpenStreetMap contributors`. No database password or service-role key is exposed to the Android client. The Worker verifies Supabase access tokens against the issuer JWKS and derives roles from trusted claims.

## Runtime endpoints

- `GET /health` — liveness only; it can return 200 while dependencies are unavailable.
- `GET /ready` — dependency readiness; returns 503 until database and all required providers pass health checks.
- `GET /v1/missions/:id/events` — durable event replay used by mobile polling.
- `GET /v1/missions/:id/tracking` — current mission/tracking snapshot.
- `GET /v1/missions/:id/events/stream` — returns 501 on the Free Worker runtime to avoid a long-lived request exceeding the CPU budget.
