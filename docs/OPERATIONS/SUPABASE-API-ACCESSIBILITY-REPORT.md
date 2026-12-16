# Supabase API accessibility report

**Project:** `yqztxlfqkmchhjksbkgh.supabase.co`  
**Checked:** 2026-12-16  
**Repository commit:** `e30fa199618554d1d8c41260b77c0a71e66d968b`

## Executive status

The hosted REST API now resolves Runner tables in the `public` schema. Anonymous access remains denied for the profile, role-request, and operational location tables. Authenticated owner-scope behavior could not be exercised in this run because no authenticated Supabase session token, confirmed disposable mailbox, service-role key, or admin cleanup credential was available.

The repository is configured to keep operational and location tables behind the trusted Runner API. Direct Data API access is not currently an intended client path for `runner_location_snapshots`.

## Live REST checks

Requests used the project publishable key and read-only `GET` requests. No data was created or changed.

| Request                                                       |                       Result | Interpretation                                                  |
| ------------------------------------------------------------- | ---------------------------: | --------------------------------------------------------------- |
| `/rest/v1/profiles?select=id&limit=1`                         | HTTP 401, PostgreSQL `42501` | Table resolves; anonymous `SELECT` is denied                    |
| `/rest/v1/profiles` with `Accept-Profile: public`             | HTTP 401, PostgreSQL `42501` | Explicit `public` schema resolves; anonymous `SELECT` is denied |
| `/rest/v1/runner_role_requests?select=id&limit=1`             | HTTP 401, PostgreSQL `42501` | Table resolves; anonymous `SELECT` is denied                    |
| `/rest/v1/runner_role_requests` with `Accept-Profile: public` | HTTP 401, PostgreSQL `42501` | Explicit `public` schema resolves; anonymous `SELECT` is denied |
| `/rest/v1/runner_location_snapshots?select=*&limit=0`         | HTTP 401, PostgreSQL `42501` | Table resolves; anonymous `SELECT` is denied                    |
| `/rest/v1/runner_location_snapshots?select=*&limit=1`         | HTTP 401, PostgreSQL `42501` | Table resolves; anonymous `SELECT` is denied                    |

The REST root returned `Secret API key required`. That root endpoint is not needed for table requests made with the publishable key.

## `runner_location_snapshots` definition

The authoritative migration defines the table as follows:

- `runner_id uuid primary key`, referencing `public.runner_profiles(runner_id)` with `ON DELETE RESTRICT`.
- `latitude double precision`, constrained to `-90` through `90`.
- `longitude double precision`, constrained to `-180` through `180`.
- `accuracy_metres real`, required and constrained to greater than `0` and at most `100`.
- Optional `heading_degrees`, constrained to `[0, 360)`.
- Optional `speed_metres_per_second`, constrained to `[0, 100]`.
- `captured_at`, `received_at`, and `expires_at` timestamps.
- `sequence bigint`, required and greater than `0`.
- `expires_at > received_at`.
- `captured_at <= received_at + interval '2 minutes'`.
- An index on `(expires_at, received_at)`.

The table comment states that it stores only the latest consented active-mission position. Continuous route history is intentionally excluded.

## RLS and grants

The operational RLS migration applies:

```sql
alter table public.runner_location_snapshots enable row level security;
revoke all on table public.runner_location_snapshots from public, anon, authenticated;
```

This means the `anon` and `authenticated` PostgREST roles have no direct table privileges. The table has no client-facing owner policy in the reviewed migration. The trusted Runner API is the intended access path for location ingestion and reads.

The live anonymous `42501` result is consistent with this configuration. It confirms that exposing `public` through the Data API did not accidentally grant access to the location snapshot table.

## Authenticated RLS verification status

The following checks remain pending because no authenticated session token was available:

1. Authenticated User A cannot read another user’s location snapshot through the direct Data API.
2. Authenticated User A cannot insert, update, or delete a location snapshot through the direct Data API.
3. Authenticated User A can use the trusted Runner API only through its mission-scoped and consent-aware authorization path.

A confirmed disposable test identity or an administrator-controlled temporary identity is required to execute those checks. The test account must be deleted after verification.

## Mock session test

A temporary harness attached a bearer token, the project API key, and `Accept-Profile: public`, then queried the snapshot endpoint with an unsigned JSON Web Token.

- Header contract: passed. The request carried `authorization`, `apikey`, and `accept-profile`.
- Forged token handling: passed. Supabase rejected the unsigned token with HTTP 401.
- Row-level policy evaluation: not performed. An unsigned token never reaches policy evaluation, so this run says nothing about row ownership.

The harness is safe to repeat: it creates no users and writes no rows.

## Security hardening

1. **Keep the Dashboard as the exposed-schema authority.** A role-level `pgrst.db_schemas` value overrides the Dashboard list and produces `PGRST106` when the requested schema is absent. Check the `authenticator` role configuration with:

   ```sql
   select rolname, rolconfig
   from pg_catalog.pg_roles
   where rolname = 'authenticator';
   ```

   Clear a stale pin with `alter role authenticator reset "pgrst.db_schemas";`. Pinning the role to `public` alone silently hides any schema added later.

2. **Verify owner scope with a confirmed disposable identity.** Signup is open but email confirmation is not automatic, so a real signed-in test needs a confirmed address or an admin-created user that is deleted afterwards.
3. **Keep operational and location tables off the direct Data API.** No `anon` or `authenticated` grant exists on `runner_location_snapshots`; keep it that way and serve location data through the trusted Runner API with mission-scoped consent checks.
4. **Re-run the anonymous probe after any schema or grant change.** The expected result is HTTP 401 with `42501`, never an empty `200`.
5. **Add a secret-key boundary check.** The REST root requires a secret key, so service-role keys must stay server-side and never ship in an Expo public variable.

## Release impact

- Public schema routing: **verified live**.
- Anonymous profile and role-request reads: **denied live**.
- Anonymous location snapshot reads: **denied live**.
- Location snapshot schema and repository RLS configuration: **verified from migration**.
- Authenticated owner-scope REST tests: **pending session credential**.
- Direct location Data API access: **intentionally denied**.
- Mock session header and forged-token handling: **verified**.
