-- Reassert the private-by-default boundary for Runner operational tables.
-- The live ACL audit found client-role grants despite RLS being enabled.
-- Keep profiles and runner_role_requests out of this list: they have scoped owner policies.

begin;

do $runner_acl$
begin
  if to_regrole('anon') is not null and to_regrole('authenticated') is not null then
    alter table public.runner_profiles enable row level security;
    execute 'revoke all on table public.runner_profiles from public, anon, authenticated';
    alter table public.runner_capabilities enable row level security;
    execute 'revoke all on table public.runner_capabilities from public, anon, authenticated';
    alter table public.runner_jurisdictions enable row level security;
    execute 'revoke all on table public.runner_jurisdictions from public, anon, authenticated';
    alter table public.missions enable row level security;
    execute 'revoke all on table public.missions from public, anon, authenticated';
    alter table public.mission_legs enable row level security;
    execute 'revoke all on table public.mission_legs from public, anon, authenticated';
    alter table public.custody_handovers enable row level security;
    execute 'revoke all on table public.custody_handovers from public, anon, authenticated';
    alter table public.mission_events enable row level security;
    execute 'revoke all on table public.mission_events from public, anon, authenticated';
    alter table public.idempotency_receipts enable row level security;
    execute 'revoke all on table public.idempotency_receipts from public, anon, authenticated';
    alter table public.dispatch_offers enable row level security;
    execute 'revoke all on table public.dispatch_offers from public, anon, authenticated';
    alter table public.transactional_outbox enable row level security;
    execute 'revoke all on table public.transactional_outbox from public, anon, authenticated';
    alter table public.runner_availability_windows enable row level security;
    execute 'revoke all on table public.runner_availability_windows from public, anon, authenticated';
    alter table public.runner_location_sharing enable row level security;
    execute 'revoke all on table public.runner_location_sharing from public, anon, authenticated';
    alter table public.runner_location_snapshots enable row level security;
    execute 'revoke all on table public.runner_location_snapshots from public, anon, authenticated';
    alter table public.mission_incidents enable row level security;
    execute 'revoke all on table public.mission_incidents from public, anon, authenticated';
    alter table public.mission_incident_events enable row level security;
    execute 'revoke all on table public.mission_incident_events from public, anon, authenticated';
    alter table public.custody_evidence_records enable row level security;
    execute 'revoke all on table public.custody_evidence_records from public, anon, authenticated';
    alter table public.outbox_replay_audit enable row level security;
    execute 'revoke all on table public.outbox_replay_audit from public, anon, authenticated';
    alter table public.runner_push_devices enable row level security;
    execute 'revoke all on table public.runner_push_devices from public, anon, authenticated';
    alter table public.push_notification_deliveries enable row level security;
    execute 'revoke all on table public.push_notification_deliveries from public, anon, authenticated';
    alter table public.runner_role_provisioning_audit enable row level security;
    execute 'revoke all on table public.runner_role_provisioning_audit from public, anon, authenticated';

    execute 'alter default privileges for role postgres in schema public revoke all on tables from public, anon, authenticated';
    execute 'alter default privileges for role postgres in schema public revoke all on sequences from public, anon, authenticated';

    if to_regrole('supabase_admin') is not null then
      execute 'alter default privileges for role supabase_admin in schema public revoke all on tables from public, anon, authenticated';
      execute 'alter default privileges for role supabase_admin in schema public revoke all on sequences from public, anon, authenticated';
    end if;
  end if;
end;
$runner_acl$;

commit;
