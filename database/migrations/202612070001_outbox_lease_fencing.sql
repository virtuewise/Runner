-- Fence transactional outbox acknowledgements so an expired worker cannot
-- overwrite the result of a newer worker that reclaimed the same message.
begin;
alter table public.transactional_outbox
  add column lease_token uuid;
create index transactional_outbox_active_lease_token_idx
  on public.transactional_outbox (lease_token)
  where lease_token is not null;
commit;
