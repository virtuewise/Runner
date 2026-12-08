-- Provision a profile atomically when a Supabase Auth user is created.
create or replace function public.handle_new_runner_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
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

drop trigger if exists on_auth_user_created_runner_profile on auth.users;
create trigger on_auth_user_created_runner_profile
  after insert on auth.users
  for each row execute function public.handle_new_runner_user();
