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
commit;
