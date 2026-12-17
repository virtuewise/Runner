-- RUNNER verified capability, fleet and mission eligibility foundation.
-- Apply after 20261217000100_runner_multi_role_requests.sql.
-- Credential evidence is private metadata; verification decisions are server-authored.

create table public.runner_verification_documents (
  id uuid primary key default gen_random_uuid(),
  subject_type text not null check (subject_type in ('runner','vehicle','organization')),
  subject_id uuid not null,
  document_type text not null check (document_type in (
    'identity','driver_license','vehicle_registration','vehicle_insurance',
    'professional_permit','training_certificate','business_registration','other'
  )),
  storage_object_path text not null unique,
  issuer text,
  reference_last4 text,
  status text not null default 'pending' check (status in ('pending','verified','rejected','expired','revoked')),
  issued_at timestamptz,
  expires_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete restrict,
  reviewed_at timestamptz,
  review_reason_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (expires_at is null or issued_at is null or expires_at > issued_at),
  check ((status = 'pending' and reviewed_at is null) or status <> 'pending')
);
create index runner_verification_documents_expiry_idx
  on public.runner_verification_documents (expires_at)
  where status = 'verified' and expires_at is not null;
create index runner_verification_documents_subject_idx
  on public.runner_verification_documents (subject_type, subject_id, status);

create table public.runner_qualifications (
  id uuid primary key default gen_random_uuid(),
  runner_id uuid not null references public.runner_profiles(runner_id) on delete restrict,
  qualification_code text not null,
  document_id uuid references public.runner_verification_documents(id) on delete restrict,
  issuer text,
  status text not null default 'pending' check (status in ('pending','verified','suspended','revoked','expired')),
  valid_from timestamptz,
  valid_until timestamptz,
  verified_by uuid references auth.users(id) on delete restrict,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (runner_id, qualification_code),
  check (valid_until is null or valid_from is null or valid_until > valid_from),
  check ((status = 'verified' and verified_by is not null and verified_at is not null) or status <> 'verified')
);
create index runner_qualifications_active_idx
  on public.runner_qualifications (runner_id, qualification_code)
  where status = 'verified';

alter table public.runner_capabilities
  add column if not exists verified_by uuid references auth.users(id) on delete restrict,
  add column if not exists verified_at timestamptz,
  add column if not exists verification_document_id uuid references public.runner_verification_documents(id) on delete restrict,
  add column if not exists suspended_at timestamptz,
  add column if not exists revoked_at timestamptz;

create table public.runner_organizations (
  id uuid primary key default gen_random_uuid(),
  legal_name text not null check (char_length(trim(legal_name)) between 2 and 180),
  trading_name text,
  country_code char(2) not null,
  registration_number_hash text,
  verification_status text not null default 'pending'
    check (verification_status in ('pending','verified','rejected','suspended','revoked')),
  verification_document_id uuid references public.runner_verification_documents(id) on delete restrict,
  verified_by uuid references auth.users(id) on delete restrict,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.runner_organization_memberships (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.runner_organizations(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete restrict,
  membership_role text not null check (membership_role in ('owner','admin','dispatcher','fleet_manager','runner','finance_viewer')),
  status text not null default 'pending' check (status in ('pending','active','suspended','revoked')),
  invited_by uuid references auth.users(id) on delete restrict,
  approved_by uuid references auth.users(id) on delete restrict,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, user_id)
);
create index runner_org_memberships_user_idx
  on public.runner_organization_memberships (user_id, status, membership_role);

create table public.runner_vehicles (
  id uuid primary key default gen_random_uuid(),
  runner_id uuid references public.runner_profiles(runner_id) on delete restrict,
  organization_id uuid references public.runner_organizations(id) on delete restrict,
  vehicle_class text not null check (vehicle_class in ('foot','bicycle','motorcycle','car','van')),
  registration_country char(2) not null,
  registration_reference_hash text,
  capacity_grams bigint check (capacity_grams is null or capacity_grams > 0),
  status text not null default 'pending' check (status in ('pending','verified','suspended','revoked','expired')),
  registration_document_id uuid references public.runner_verification_documents(id) on delete restrict,
  insurance_document_id uuid references public.runner_verification_documents(id) on delete restrict,
  verified_by uuid references auth.users(id) on delete restrict,
  verified_at timestamptz,
  valid_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (runner_id is not null or organization_id is not null),
  check (valid_until is null or valid_until > created_at),
  check ((status = 'verified' and verified_by is not null and verified_at is not null) or status <> 'verified')
);
create index runner_vehicles_runner_idx on public.runner_vehicles (runner_id, status);
create index runner_vehicles_org_idx on public.runner_vehicles (organization_id, status);

create table public.runner_service_areas (
  id uuid primary key default gen_random_uuid(),
  runner_id uuid references public.runner_profiles(runner_id) on delete restrict,
  organization_id uuid references public.runner_organizations(id) on delete restrict,
  country_code char(2) not null,
  city_code text,
  service_area_code text not null,
  status text not null default 'pending' check (status in ('pending','approved','suspended','revoked')),
  approved_by uuid references auth.users(id) on delete restrict,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  check (runner_id is not null or organization_id is not null),
  unique nulls not distinct (runner_id, organization_id, service_area_code)
);
create index runner_service_areas_lookup_idx
  on public.runner_service_areas (service_area_code, status);

create table public.mission_capability_requirements (
  mission_category text not null,
  capability_code text not null,
  required boolean not null default true,
  primary key (mission_category, capability_code)
);

alter table public.mission_legs
  add column if not exists service_area_code text,
  add column if not exists required_vehicle_class text
    check (required_vehicle_class is null or required_vehicle_class in ('foot','bicycle','motorcycle','car','van'));

-- The database evaluates eligibility using authoritative credentials, not client claims.
-- Every jurisdiction on a leg must be approved for the Runner. If a service-area code is
-- supplied, an exact active Runner or organization service-area grant is also required.
create or replace function public.evaluate_runner_mission_eligibility(
  p_mission_id uuid,
  p_leg_id uuid,
  p_runner_id uuid,
  p_vehicle_id uuid default null,
  p_organization_id uuid default null
)
returns table (eligible boolean, reason_codes text[])
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_mission public.missions%rowtype;
  v_leg public.mission_legs%rowtype;
  v_runner public.runner_profiles%rowtype;
  v_vehicle public.runner_vehicles%rowtype;
  v_reasons text[] := array[]::text[];
begin
  select * into v_mission from public.missions where id = p_mission_id;
  if not found then
    return query select false, array['MISSION_NOT_FOUND']::text[];
    return;
  end if;

  select * into v_leg from public.mission_legs where id = p_leg_id and mission_id = p_mission_id;
  if not found then
    return query select false, array['LEG_NOT_FOUND']::text[];
    return;
  end if;

  select * into v_runner from public.runner_profiles where runner_id = p_runner_id;
  if not found then
    return query select false, array['RUNNER_PROFILE_NOT_FOUND']::text[];
    return;
  end if;

  if v_runner.identity_status <> 'verified' then v_reasons := array_append(v_reasons, 'IDENTITY_NOT_VERIFIED'); end if;
  if v_runner.qualification_status <> 'qualified' then v_reasons := array_append(v_reasons, 'RUNNER_NOT_QUALIFIED'); end if;
  if not v_runner.is_active then v_reasons := array_append(v_reasons, 'RUNNER_INACTIVE'); end if;
  if v_runner.max_declared_value_minor < v_mission.declared_value_minor then
    v_reasons := array_append(v_reasons, 'DECLARED_VALUE_LIMIT_EXCEEDED');
  end if;

  if exists (
    select 1 from public.mission_capability_requirements r
    where r.mission_category = v_mission.category and r.required
      and not exists (
        select 1 from (
          select 1 from public.runner_capabilities c
          where c.runner_id = p_runner_id and c.capability_code = r.capability_code
            and c.status = 'verified' and (c.valid_until is null or c.valid_until > now())
            and c.suspended_at is null and c.revoked_at is null
            and (c.verification_document_id is null or exists (
              select 1 from public.runner_verification_documents d
              where d.id = c.verification_document_id and d.status = 'verified'
                and (d.expires_at is null or d.expires_at > now())
            ))
          union all
          select 1 from public.runner_qualifications q
          where q.runner_id = p_runner_id and q.qualification_code = r.capability_code
            and q.status = 'verified'
            and (q.valid_from is null or q.valid_from <= now())
            and (q.valid_until is null or q.valid_until > now())
            and (q.document_id is null or exists (
              select 1 from public.runner_verification_documents d
              where d.id = q.document_id and d.status = 'verified'
                and (d.expires_at is null or d.expires_at > now())
            ))
        ) eligible_capability
      )
  ) then v_reasons := array_append(v_reasons, 'REQUIRED_CAPABILITY_MISSING_OR_EXPIRED'); end if;

  if exists (
    select 1 from unnest(coalesce(v_leg.jurisdiction_codes, array[]::text[])) j(code)
    where not exists (
      select 1 from public.runner_jurisdictions x
      where x.runner_id = p_runner_id and upper(x.country_code::text) = upper(j.code)
        and x.status = 'approved'
    )
  ) then v_reasons := array_append(v_reasons, 'JURISDICTION_NOT_APPROVED'); end if;

  if v_leg.service_area_code is not null and not exists (
    select 1 from public.runner_service_areas a
    where a.status = 'approved' and a.service_area_code = v_leg.service_area_code
      and (a.runner_id = p_runner_id or (
        p_organization_id is not null and a.organization_id = p_organization_id
      ))
  ) then v_reasons := array_append(v_reasons, 'SERVICE_AREA_NOT_APPROVED'); end if;

  if p_vehicle_id is not null then
    select * into v_vehicle from public.runner_vehicles
    where id = p_vehicle_id and status = 'verified'
      and (valid_until is null or valid_until > now())
      and (runner_id = p_runner_id or (p_organization_id is not null and organization_id = p_organization_id));
    if not found then
      v_reasons := array_append(v_reasons, 'VEHICLE_NOT_VERIFIED_OR_NOT_AUTHORIZED');
    else
      if v_leg.required_vehicle_class is not null and v_vehicle.vehicle_class <> v_leg.required_vehicle_class then
        v_reasons := array_append(v_reasons, 'VEHICLE_CLASS_MISMATCH');
      end if;
      if v_vehicle.organization_id is not null and not exists (
        select 1 from public.runner_organization_memberships m
        where m.organization_id = v_vehicle.organization_id and m.user_id = p_runner_id
          and m.status = 'active' and m.membership_role in ('owner','admin','fleet_manager','runner')
      ) then
        v_reasons := array_append(v_reasons, 'FLEET_MEMBERSHIP_NOT_ACTIVE');
      end if;
    end if;
  elsif v_leg.required_vehicle_class is not null then
    v_reasons := array_append(v_reasons, 'REQUIRED_VEHICLE_NOT_SELECTED');
  end if;

  if p_organization_id is not null and not exists (
    select 1 from public.runner_organization_memberships m
    join public.runner_organizations o on o.id = m.organization_id
    where m.organization_id = p_organization_id and m.user_id = p_runner_id
      and m.status = 'active' and m.membership_role in ('owner','admin','fleet_manager','runner')
      and o.verification_status = 'verified'
  ) then v_reasons := array_append(v_reasons, 'ORGANIZATION_MEMBERSHIP_NOT_VERIFIED'); end if;

  return query select cardinality(v_reasons) = 0, v_reasons;
end;
$function$;

revoke all on function public.evaluate_runner_mission_eligibility(uuid,uuid,uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.evaluate_runner_mission_eligibility(uuid,uuid,uuid,uuid,uuid) to service_role;

-- Sensitive evidence and authorization data are server-only. The mobile client may
-- submit an application through existing APIs, but cannot self-verify or self-authorize.
alter table public.runner_verification_documents enable row level security;
alter table public.runner_qualifications enable row level security;
alter table public.runner_organizations enable row level security;
alter table public.runner_organization_memberships enable row level security;
alter table public.runner_vehicles enable row level security;
alter table public.runner_service_areas enable row level security;
alter table public.mission_capability_requirements enable row level security;
alter table public.runner_capabilities enable row level security;

revoke all on public.runner_verification_documents, public.runner_qualifications,
  public.runner_organizations, public.runner_organization_memberships,
  public.runner_vehicles, public.runner_service_areas, public.mission_capability_requirements,
  public.runner_capabilities from anon, authenticated;

grant select, insert, update on public.runner_verification_documents,
  public.runner_qualifications, public.runner_organizations,
  public.runner_organization_memberships, public.runner_vehicles,
  public.runner_service_areas, public.mission_capability_requirements,
  public.runner_capabilities to service_role;

insert into storage.buckets (id, name, public)
values ('runner-verification', 'runner-verification', false)
on conflict (id) do nothing;

comment on table public.runner_verification_documents is
  'Private document metadata. Object paths refer to the private runner-verification bucket; review status is server-authored.';
comment on table public.runner_qualifications is
  'Verified qualifications with issuer, evidence and expiry; only trusted server processes may mutate verification state.';
comment on table public.runner_vehicles is
  'Verified Runner or fleet vehicles. Registration and insurance evidence is private and time-bounded.';
comment on table public.runner_service_areas is
  'Approved service-area grants for an individual Runner or verified organization.';
comment on function public.evaluate_runner_mission_eligibility(uuid,uuid,uuid,uuid,uuid) is
  'Server-only fail-closed eligibility decision. Call inside the assignment transaction and persist the result/reason codes in the audit event.';
