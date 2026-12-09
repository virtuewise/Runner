-- Cover operational foreign keys that were identified by the live Supabase performance advisor.
-- These indexes protect referential checks and common mission/leg joins as operational volume grows.
-- All indexes are additive; no application rows or access policies are changed.

create index if not exists custody_evidence_records_leg_idx
  on public.custody_evidence_records (leg_id);

create index if not exists custody_evidence_records_mission_idx
  on public.custody_evidence_records (mission_id);

create index if not exists custody_handovers_from_leg_idx
  on public.custody_handovers (from_leg_id);

create index if not exists custody_handovers_to_leg_idx
  on public.custody_handovers (to_leg_id);

create index if not exists dispatch_offers_mission_idx
  on public.dispatch_offers (mission_id);

create index if not exists mission_incidents_leg_idx
  on public.mission_incidents (leg_id);

create index if not exists missions_assigned_runner_idx
  on public.missions (assigned_runner_id);
