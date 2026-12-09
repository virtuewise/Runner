-- Give newly registered identities the least-privileged Runner API role.
-- Supabase's top-level JWT role remains "authenticated"; Runner reads only signed app_metadata.
update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
  || jsonb_build_object('runner_role', 'requester')
where not (coalesce(raw_app_meta_data, '{}'::jsonb) ? 'runner_role');

create or replace function public.handle_new_runner_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  trusted_app_metadata jsonb;
begin
  trusted_app_metadata := coalesce(new.raw_app_meta_data, '{}'::jsonb);
  if not (trusted_app_metadata ? 'runner_role') then
    update auth.users
    set raw_app_meta_data = trusted_app_metadata
      || jsonb_build_object('runner_role', 'requester')
    where id = new.id;
  end if;

  insert into public.profiles (id, display_name)
  values (
    new.id,
    left(nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), 80)
  )
  on conflict (id) do nothing;
  return new;
end;
$function$;

revoke all on function public.handle_new_runner_user() from public, anon, authenticated;
