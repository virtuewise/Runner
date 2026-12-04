-- Append-only custody evidence metadata. Binary objects stay in the approved private object store.
-- The API must call this command only after the storage provider verifies the uploaded object and digest.
begin;

create table public.custody_evidence_records (
  id uuid primary key,
  challenge_id uuid not null references public.custody_handovers(challenge_id) on delete restrict,
  mission_id uuid not null references public.missions(id) on delete restrict,
  leg_id uuid not null references public.mission_legs(id) on delete restrict,
  actor_id uuid not null,
  evidence_type text not null check (evidence_type in (
    'handover_photo','package_condition','seal_scan','signature','operator_note'
  )),
  storage_ref text not null check (
    length(storage_ref) between 1 and 512
    and storage_ref !~* '^(https?://|data:|file:)'
    and storage_ref !~ '(^|/)\.\.(/|$)'
  ),
  content_sha256 bytea not null check (octet_length(content_sha256) = 32),
  content_type text not null check (content_type in (
    'image/jpeg','image/png','application/pdf','application/octet-stream'
  )),
  byte_size bigint not null check (byte_size between 1 and 20971520),
  captured_at timestamptz not null,
  created_at timestamptz not null default now(),
  idempotency_key text not null check (length(idempotency_key) between 1 and 128),
  unique (storage_ref),
  unique (challenge_id,actor_id,idempotency_key)
);

create index custody_evidence_challenge_timeline_idx
  on public.custody_evidence_records (challenge_id,created_at,id);

create function public.reject_custody_evidence_mutation()
returns trigger language plpgsql as $$
begin
  raise exception 'custody_evidence_records is append-only';
end;
$$;

create trigger custody_evidence_no_update
  before update or delete on public.custody_evidence_records
  for each row execute function public.reject_custody_evidence_mutation();

create trigger custody_evidence_no_truncate
  before truncate on public.custody_evidence_records
  for each statement execute function public.reject_custody_evidence_mutation();

comment on table public.custody_evidence_records is
  'Append-only metadata for private custody evidence objects. Never store raw binary or public URLs here.';

commit;
