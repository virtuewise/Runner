-- Auditable operator-initiated replay of terminal outbox deliveries.
begin;
create table public.outbox_replay_audit (
  id bigint generated always as identity primary key,
  outbox_id uuid not null references public.transactional_outbox(id) on delete restrict,
  actor_id text not null check (length(actor_id) between 1 and 128),
  reason text not null check (length(reason) between 3 and 500),
  idempotency_key text not null check (length(idempotency_key) between 1 and 128),
  replayed_at timestamptz not null,
  unique (actor_id, idempotency_key)
);
create index outbox_replay_audit_message_idx
  on public.outbox_replay_audit (outbox_id, replayed_at desc);

create function public.reject_outbox_replay_audit_mutation()
returns trigger language plpgsql as $
begin
  raise exception 'outbox_replay_audit is append-only';
end;
$;
create trigger outbox_replay_audit_no_update
  before update or delete on public.outbox_replay_audit
  for each row execute function public.reject_outbox_replay_audit_mutation();
create trigger outbox_replay_audit_no_truncate
  before truncate on public.outbox_replay_audit
  for each statement execute function public.reject_outbox_replay_audit_mutation();
commit;
