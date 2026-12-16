-- RUNNER push notification recipient resolution and enqueue.
-- Supabase-only: reads auth.users role metadata and mission participants.
-- Private functions are executable only by the API login and are not PostgREST-exposed.

alter table public.runner_push_devices
  add constraint runner_push_devices_user_fk
  foreign key (user_id) references public.profiles (id) on delete cascade;
alter table public.push_notification_deliveries
  add constraint push_notification_deliveries_user_fk
  foreign key (user_id) references public.profiles (id) on delete cascade;

create or replace function runner_internal.notification_for_event(
  p_event_type text,
  p_payload jsonb
)
returns table (user_id uuid, title text, body text, route text)
language plpgsql
stable
security definer
set search_path = pg_catalog, public, auth
as $function$
declare
  mission_id uuid;
  offer_state text;
  to_status text;
begin
  if p_event_type is null or p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    return;
  end if;

  if p_event_type = 'dispatch.offer_created' then
    return query
    select rp.runner_id, 'New dispatch offer'::text,
      'You have a mission offer. Open RUNNER to accept or decline before it expires.'::text,
      '/operations'::text
    from public.runner_profiles as rp
    where rp.runner_id = (p_payload ->> 'runnerId')::uuid
      and rp.is_active;
    return;
  end if;

  if p_event_type in (
    'dispatch.offer_accepted', 'dispatch.offer_declined',
    'dispatch.offer_expired', 'dispatch.offer_revoked'
  ) then
    offer_state := replace(split_part(p_event_type, '_', 2), '_', ' ');
    return query
    select u.id, 'Dispatch offer ' || offer_state,
      'An offer you dispatched is now ' || offer_state || '.', '/operations'::text
    from auth.users as u
    where u.raw_app_meta_data ->> 'runner_role' = 'dispatcher';
    return;
  end if;

  if p_event_type like 'incident.%' then
    return query
    select u.id,
      case when p_event_type = 'incident.reported' then 'Incident reported' else 'Incident updated' end,
      case when p_event_type = 'incident.reported'
        then 'A new incident requires review.' else 'An incident changed status.' end,
      '/operations'::text
    from auth.users as u
    where u.raw_app_meta_data ->> 'runner_role' in ('dispatcher', 'trust_operator');
    return;
  end if;

  if p_event_type in ('mission.status_changed', 'custody.challenge_issued') then
    mission_id := (p_payload ->> 'missionId')::uuid;
    if mission_id is null then
      return;
    end if;
    to_status := coalesce(p_payload ->> 'toStatus', 'updated');
    return query
    select u.id,
      case when p_event_type = 'custody.challenge_issued'
        then 'Custody confirmation needed' else 'Mission updated' end,
      case when p_event_type = 'custody.challenge_issued'
        then 'A handover is waiting for your confirmation.' else 'Mission status is now ' || to_status || '.' end,
      '/mission/' || mission_id::text
    from (
      select m.requester_id as uid
      from public.missions as m
      where m.id = mission_id
      union
      select m.assigned_runner_id
      from public.missions as m
      where m.id = mission_id and m.assigned_runner_id is not null
      union
      select l.assigned_runner_id
      from public.mission_legs as l
      where l.mission_id = mission_id and l.assigned_runner_id is not null
    ) as participants
    join auth.users as u on u.id = participants.uid;
  end if;
end;
$function$;

create or replace function runner_internal.enqueue_push_for_outbox()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, runner_internal
as $function$
begin
  if new.published_at is not null and old.published_at is null then
    insert into public.push_notification_deliveries
      (outbox_message_id, user_id, device_id, event_type, route, title, body)
    select new.id, n.user_id, d.id, new.event_type, n.route, n.title, n.body
    from runner_internal.notification_for_event(new.event_type, new.payload) as n
    join public.runner_push_devices as d on d.user_id = n.user_id and d.enabled
    where n.user_id is not null
    on conflict (outbox_message_id, device_id) do nothing;
  end if;
  return null;
end;
$function$;

create trigger enqueue_push_for_outbox
  after update of published_at on public.transactional_outbox
  for each row execute function runner_internal.enqueue_push_for_outbox();

revoke all on function runner_internal.notification_for_event(text, jsonb)
  from public, anon, authenticated;
revoke all on function runner_internal.enqueue_push_for_outbox()
  from public, anon, authenticated;
grant execute on function runner_internal.notification_for_event(text, jsonb) to runner_api;
