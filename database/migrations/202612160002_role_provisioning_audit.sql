-- Audit of trusted Runner role provisioning in Supabase app_metadata.
-- Only trusted administration may write; clients never read or write this table.
begin;

create table public.runner_role_provisioning_audit (
  id bigint generated always as identity primary key,
  target_user_id uuid not null,
  target_email text check (target_email is null or length(target_email) <= 320),
  previous_role text check (previous_role is null or previous_role in ('requester', 'runner', 'dispatcher', 'trust_operator')),
  new_role text not null check (new_role in ('requester', 'runner', 'dispatcher', 'trust_operator')),
  actor text not null check (length(actor) between 3 and 320),
  reason text not null check (length(reason) between 3 and 500),
  created_at timestamptz not null default now(),
  unique (target_user_id, new_role, created_at)
);
create index runner_role_provisioning_audit_target_idx
  on public.runner_role_provisioning_audit (target_user_id, created_at desc);
comment on table public.runner_role_provisioning_audit is
  'Append-only history of trusted role grants and revocations. Never a client authorization source.';

create function public.reject_runner_role_provisioning_audit_mutation()
returns trigger language plpgsql as 'BEGIN RAISE EXCEPTION ''runner_role_provisioning_audit is append-only''; END;';
create trigger runner_role_provisioning_audit_no_update
  before update or delete on public.runner_role_provisioning_audit
  for each row execute function public.reject_runner_role_provisioning_audit_mutation();
create trigger runner_role_provisioning_audit_no_truncate
  before truncate on public.runner_role_provisioning_audit
  for each statement execute function public.reject_runner_role_provisioning_audit_mutation();

alter table public.runner_role_provisioning_audit enable row level security;

-- Supabase client roles exist only on Supabase; guard role statements so the same SQL runs on plain PostgreSQL (CI).
do $client_roles$
begin
  if to_regrole('anon') is not null and to_regrole('authenticated') is not null then
    revoke all on table public.runner_role_provisioning_audit from public, anon, authenticated;
  end if;
  if to_regrole('runner_api') is not null then
    grant select, insert on table public.runner_role_provisioning_audit to runner_api;
  end if;
end;
$client_roles$;

commit;
