-- Runner profile capabilities remain self-owned; privileged operational roles are still
-- assigned only by trusted server processes in auth.users.raw_app_meta_data.
alter table public.profiles
  add column if not exists phone text,
  add column if not exists preferences jsonb not null default '{}'::jsonb;

alter table public.profiles
  drop constraint if exists profiles_phone_length,
  drop constraint if exists profiles_preferences_object;

alter table public.profiles
  add constraint profiles_phone_length
    check (phone is null or char_length(phone) between 7 and 32),
  add constraint profiles_preferences_object
    check (jsonb_typeof(preferences) = 'object');

comment on column public.profiles.phone is 'User-owned contact number; operational verification remains server-side.';
comment on column public.profiles.preferences is 'User-owned product preferences, never an authorization source.';

create table if not exists public.runner_role_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  requested_role text not null check (requested_role in ('runner', 'requester', 'dispatcher', 'trust_operator')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'withdrawn')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.runner_role_requests enable row level security;
revoke all on table public.runner_role_requests from anon, authenticated;
grant select, insert, update on table public.runner_role_requests to authenticated;

create policy runner_role_requests_select_own
  on public.runner_role_requests for select to authenticated
  using ((select auth.uid()) = user_id);
create policy runner_role_requests_insert_own
  on public.runner_role_requests for insert to authenticated
  with check ((select auth.uid()) = user_id and status = 'pending');
create policy runner_role_requests_update_own
  on public.runner_role_requests for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id and status in ('pending', 'withdrawn'));

create or replace function public.set_role_request_updated_at()
returns trigger language plpgsql security definer set search_path = pg_catalog
as $function$
begin
  new.updated_at := now();
  return new;
end;
$function$;
revoke all on function public.set_role_request_updated_at() from public, anon, authenticated;
drop trigger if exists runner_role_requests_set_updated_at on public.runner_role_requests;
create trigger runner_role_requests_set_updated_at before update on public.runner_role_requests
for each row execute function public.set_role_request_updated_at();

-- Capture the declared agenda as a non-privileged request. New identities still receive
-- requester in signed app_metadata; approval is a separate trusted operation.
create or replace function public.handle_new_runner_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  trusted_app_metadata jsonb;
  requested_role text;
begin
  trusted_app_metadata := coalesce(new.raw_app_meta_data, '{}'::jsonb);
  if not (trusted_app_metadata ? 'runner_role') then
    update auth.users
    set raw_app_meta_data = trusted_app_metadata || jsonb_build_object('runner_role', 'requester')
    where id = new.id;
  end if;

  insert into public.profiles (id, display_name, phone)
  values (
    new.id,
    left(nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), 80),
    left(nullif(trim(new.raw_user_meta_data ->> 'phone'), ''), 32)
  ) on conflict (id) do nothing;

  requested_role := new.raw_user_meta_data ->> 'runner_agenda';
  if requested_role in ('runner', 'requester', 'dispatcher', 'trust_operator') then
    insert into public.runner_role_requests (user_id, requested_role)
    values (new.id, requested_role)
    on conflict (user_id) do update set requested_role = excluded.requested_role, status = 'pending';
  end if;
  return new;
end;
$function$;
revoke all on function public.handle_new_runner_user() from public, anon, authenticated;

insert into storage.buckets (id, name, public)
values ('runner-avatars', 'runner-avatars', false)
on conflict (id) do nothing;

create policy runner_avatar_select_own on storage.objects for select to authenticated
using (bucket_id = 'runner-avatars' and (storage.foldername(name))[1] = (select auth.uid()::text));
create policy runner_avatar_insert_own on storage.objects for insert to authenticated
with check (bucket_id = 'runner-avatars' and (storage.foldername(name))[1] = (select auth.uid()::text));
create policy runner_avatar_update_own on storage.objects for update to authenticated
using (bucket_id = 'runner-avatars' and (storage.foldername(name))[1] = (select auth.uid()::text))
with check (bucket_id = 'runner-avatars' and (storage.foldername(name))[1] = (select auth.uid()::text));
create policy runner_avatar_delete_own on storage.objects for delete to authenticated
using (bucket_id = 'runner-avatars' and (storage.foldername(name))[1] = (select auth.uid()::text));
