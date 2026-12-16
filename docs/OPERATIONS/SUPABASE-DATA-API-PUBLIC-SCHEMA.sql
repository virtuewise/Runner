-- Runner / Supabase Data API schema repair
--
-- Purpose:
--   Make public the default PostgREST schema for the Runner REST client while
--   preserving the existing authenticated-only profile grants and RLS policies.
--
-- Apply in the Supabase SQL Editor with an owner/admin database role only after
-- adding `public` to Data API > Exposed schemas in the Supabase Dashboard.
-- The dashboard setting is the hosted Supabase source of truth. The
-- `authenticator` role setting below is the PostgREST in-database fallback and
-- may be rejected on managed projects; do not weaken RLS or grant anon table
-- access to make the endpoint respond.

begin;

-- The API role must be able to enter the exposed schema. This does not grant
-- table access; table grants and RLS remain the enforcement boundary.
grant usage on schema public to anon, authenticated, service_role;

-- Preserve the Runner profile contract: only signed-in users can access their
-- own rows, enforced by the policies in the identity/profile migrations.
grant select, insert, update, delete
  on table public.profiles to authenticated;
revoke all on table public.profiles from anon;

-- Preserve the role-request contract: signed-in users can read/create/update
-- only their own pending or withdrawn request, enforced by RLS policies.
grant select, insert, update
  on table public.runner_role_requests to authenticated;
revoke all on table public.runner_role_requests from anon;

-- Direct Data API access to operational and location tables remains disabled.
-- The trusted Runner API is the intended access path for those tables.
revoke all on table public.runner_profiles from anon, authenticated;
revoke all on table public.runner_location_sharing from anon, authenticated;
revoke all on table public.runner_location_snapshots from anon, authenticated;

commit;

-- Inspect which role-level PostgREST configuration is actually in effect.
-- A stale `pgrst.db_schemas` value overrides the Dashboard exposed-schema list
-- and causes PGRST106 ("The schema must be one of the following: ...").
select
  rolname,
  rolconfig
from pg_catalog.pg_roles
where rolname in ('anon', 'authenticated', 'authenticator', 'postgres', 'service_role');

-- The Dashboard Data API exposed-schema list is the hosted source of truth.
-- If the query above shows a leftover pgrst.db_schemas value on the
-- authenticator role, clear it so the Dashboard configuration applies again.
-- Do not pin the role to 'public' unless you also maintain every other exposed
-- schema in that same string; a pinned value silently hides later additions.
alter role authenticator reset "pgrst.db_schemas";

-- Refresh PostgREST's configuration and schema cache without a restart.
notify pgrst, 'reload config';
notify pgrst, 'reload schema';

-- Verification queries. Expected:
--   public schema usage: true for anon/authenticated
--   authenticated table privileges: true for profile and role request tables
--   anon table privileges: false for profile and role request tables
select
  has_schema_privilege('anon', 'public', 'USAGE') as anon_public_usage,
  has_schema_privilege('authenticated', 'public', 'USAGE') as authenticated_public_usage,
  has_table_privilege('authenticated', 'public.profiles', 'SELECT,INSERT,UPDATE,DELETE')
    as authenticated_profile_dml,
  has_table_privilege('anon', 'public.profiles', 'SELECT') as anon_profile_select,
  has_table_privilege('authenticated', 'public.runner_role_requests', 'SELECT,INSERT,UPDATE')
    as authenticated_role_request_dml,
  has_table_privilege('anon', 'public.runner_role_requests', 'SELECT')
    as anon_role_request_select;

-- RLS remains enabled and must be true for all user-owned tables.
select
  c.relname as table_name,
  c.relrowsecurity as row_level_security_enabled,
  c.relforcerowsecurity as row_level_security_forced
from pg_catalog.pg_class as c
where c.relnamespace = (
  select n.oid
  from pg_catalog.pg_namespace as n
  where n.nspname = 'public'
)
  and c.relname in ('profiles', 'runner_role_requests', 'runner_location_sharing', 'runner_location_snapshots')
order by c.relname;
