-- Pin append-only trigger functions to a trusted catalog-only search path.
-- These functions reference no application objects; pg_catalog is sufficient.
alter function public.reject_custody_evidence_mutation() set search_path = pg_catalog;
alter function public.reject_mission_event_mutation() set search_path = pg_catalog;
alter function public.reject_outbox_replay_audit_mutation() set search_path = pg_catalog;
