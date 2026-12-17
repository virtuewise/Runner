-- Allow one identity to request multiple operating agendas.
-- Requests remain non-privileged; trusted administration alone grants app_metadata roles.
alter table public.runner_role_requests
  drop constraint if exists runner_role_requests_user_id_key;

alter table public.runner_role_requests
  add constraint runner_role_requests_user_role_key
  unique (user_id, requested_role);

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
    on conflict (user_id, requested_role) do update
      set status = 'pending';
  end if;
  return new;
end;
$function$;

revoke all on function public.handle_new_runner_user() from public, anon, authenticated;

comment on table public.runner_role_requests is
  'Non-privileged role applications. A user may request multiple agendas; operational roles are granted only by trusted server-side administration.';
