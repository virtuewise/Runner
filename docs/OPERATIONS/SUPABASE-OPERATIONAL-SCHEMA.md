# Supabase operational schema rollout

## Scope

The ordered migrations in `supabase/migrations` mirror the operational SQL source in `database/migrations`. They establish Runner profiles, missions and legs, dispatch offers, custody handovers and evidence metadata, Runner availability and consented latest-location snapshots, incidents, idempotency receipts, and the transactional outbox.

The final operational RLS migration enables row-level security on every operational table and revokes direct `PUBLIC`, `anon`, and `authenticated` table privileges. It deliberately creates no client-facing policies. Operational access must go through the authenticated Runner API until individual policies or narrowly scoped RPCs have been reviewed and tested.

## Deployment gates

- These files are a proposed migration set. A pull request or successful offline validation does not apply them to the live Supabase project.
- Confirm a recoverable backup and a tested restore path before applying the DDL.
- Apply the ordered migrations in a controlled release window using the migration owner.
- Verify every operational table has RLS enabled and no direct grants to `anon` or `authenticated`.
- Verify the API runtime uses a protected server-side database credential, never a mobile-embedded secret.
- Exercise authenticated mission, dispatch, custody, incident, and outbox transactions against the migrated database before enabling real operations.
- Keep Supabase Preview skips visible; a skipped preview is not deployment evidence.

## Source-of-truth discipline

`database/migrations` remains the source used by the PostgreSQL migration runner and integration tests. The timestamped Supabase migration files are deployment mirrors of those ordered SQL files. Any future change to an operational migration must update both copies and be reviewed for checksum/content parity in CI before deployment.

## Security posture

No anonymous or authenticated client role receives direct access to operational tables. The service-side API is responsible for JWT verification, role authorization, ownership checks, idempotency, transaction boundaries, and audit events. A server credential is privileged and must remain outside the mobile application and public build configuration.
