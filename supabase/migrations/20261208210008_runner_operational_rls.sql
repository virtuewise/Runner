-- Deny direct Supabase Data API access to operational tables until scoped policies are reviewed.
-- The trusted Runner API is the only intended operational access path at this stage.

alter table public.runner_profiles enable row level security;
revoke all on table public.runner_profiles from public, anon, authenticated;

alter table public.runner_capabilities enable row level security;
revoke all on table public.runner_capabilities from public, anon, authenticated;

alter table public.runner_jurisdictions enable row level security;
revoke all on table public.runner_jurisdictions from public, anon, authenticated;

alter table public.missions enable row level security;
revoke all on table public.missions from public, anon, authenticated;

alter table public.mission_legs enable row level security;
revoke all on table public.mission_legs from public, anon, authenticated;

alter table public.custody_handovers enable row level security;
revoke all on table public.custody_handovers from public, anon, authenticated;

alter table public.mission_events enable row level security;
revoke all on table public.mission_events from public, anon, authenticated;

alter table public.idempotency_receipts enable row level security;
revoke all on table public.idempotency_receipts from public, anon, authenticated;

alter table public.dispatch_offers enable row level security;
revoke all on table public.dispatch_offers from public, anon, authenticated;

alter table public.transactional_outbox enable row level security;
revoke all on table public.transactional_outbox from public, anon, authenticated;

alter table public.runner_availability_windows enable row level security;
revoke all on table public.runner_availability_windows from public, anon, authenticated;

alter table public.runner_location_sharing enable row level security;
revoke all on table public.runner_location_sharing from public, anon, authenticated;

alter table public.runner_location_snapshots enable row level security;
revoke all on table public.runner_location_snapshots from public, anon, authenticated;

alter table public.mission_incidents enable row level security;
revoke all on table public.mission_incidents from public, anon, authenticated;

alter table public.mission_incident_events enable row level security;
revoke all on table public.mission_incident_events from public, anon, authenticated;

alter table public.custody_evidence_records enable row level security;
revoke all on table public.custody_evidence_records from public, anon, authenticated;

alter table public.outbox_replay_audit enable row level security;
revoke all on table public.outbox_replay_audit from public, anon, authenticated;

-- New public tables and sequences are private by default for the migration owner.
alter default privileges for role postgres in schema public revoke all on tables from public, anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from public, anon, authenticated;

revoke execute on function public.reject_mission_event_mutation() from public, anon, authenticated;
revoke execute on function public.reject_custody_evidence_mutation() from public, anon, authenticated;
revoke execute on function public.reject_outbox_replay_audit_mutation() from public, anon, authenticated;
