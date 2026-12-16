begin;

-- RUNNER push notification devices and delivery queue.
-- Clients never read tokens or deliveries directly; the trusted Runner API owns registration.
-- Recipient resolution and enqueueing live in a Supabase-only migration because they read auth.users.

create table public.runner_push_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  device_id text not null check (device_id ~ '^[A-Za-z0-9._:-]{8,128}$'),
  expo_push_token text not null check (
    expo_push_token ~ '^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{8,128}\]$'
  ),
  platform text not null check (platform in ('android', 'ios')),
  enabled boolean not null default true,
  disabled_reason text check (
    disabled_reason is null
    or disabled_reason in ('device_not_registered', 'invalid_credentials', 'user_revoked')
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (user_id, device_id),
  unique (expo_push_token)
);
comment on table public.runner_push_devices is
  'Authenticated device push registrations. Tokens are never returned to clients or logs.';

create table public.push_notification_deliveries (
  id uuid primary key default gen_random_uuid(),
  outbox_message_id uuid not null,
  user_id uuid not null,
  device_id uuid not null references public.runner_push_devices (id) on delete cascade,
  event_type text not null check (length(event_type) between 1 and 128),
  route text not null check (route ~ '^/[A-Za-z0-9/_-]{0,159}$'),
  title text not null check (length(title) between 1 and 120),
  body text not null check (length(body) between 1 and 240),
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'expired')),
  attempts integer not null default 0 check (attempts >= 0),
  available_at timestamptz not null default now(),
  lease_until timestamptz,
  lease_token uuid,
  last_error text check (last_error is null or length(last_error) <= 64),
  receipt_id text check (receipt_id is null or length(receipt_id) between 1 and 128),
  receipt_attempts integer not null default 0 check (receipt_attempts >= 0),
  receipt_checked_at timestamptz,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (outbox_message_id, device_id)
);
create index push_deliveries_due_idx
  on public.push_notification_deliveries (available_at) where status = 'pending';
create index push_deliveries_receipt_idx
  on public.push_notification_deliveries (sent_at)
  where status = 'sent' and receipt_checked_at is null;

alter table public.runner_push_devices enable row level security;
alter table public.push_notification_deliveries enable row level security;

-- Supabase client roles exist only on Supabase; guard the revokes so the same SQL runs on plain PostgreSQL (CI).
do $client_roles$
begin
  if to_regrole('anon') is not null and to_regrole('authenticated') is not null then
    revoke all on table public.runner_push_devices from public, anon, authenticated;
    revoke all on table public.push_notification_deliveries from public, anon, authenticated;
  end if;
end;
$client_roles$;

commit;
