-- Reassert the private-by-default boundary for Runner operational tables.
-- The live ACL audit found client-role grants despite RLS being enabled.
-- Keep profiles and runner_role_requests out of this list: they have scoped owner policies.

begin;

do $runner_acl$
declare
  table_name text;
  operational_tables text[] := array[
    'runner_profiles',
    'runner_capabilities',
    'runner_jurisdictions',
    'missions',
    'mission_legs',
    'custody_handovers',
    'mission_events',
    'idempotency_receipts',
    'dispatch_offers',
    'transactional_outbox',
    'runner_availability_windows',
    'runner_location_sharing',
    'runner_location_snapshots',
    'mission_incidents',
    'mission_incident_events',
    'custody_evidence_records',
    'outbox_replay_audit',
    'runner_push_devices',
    'push_notification_deliveries',
    'runner_role_provisioning_audit'
  ];
begin
  if to_regrole('anon') is not null and to_regrole('authenticated') is not null then
    foreach table_name in array operational_tables loop
      execute format(
        'alter table public.%I enable row level security',
        table_name
      );
      execute format(
        'revoke all on table public.%I from public, anon, authenticated',
        table_name
      );
    end loop;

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
