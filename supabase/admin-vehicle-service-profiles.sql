-- White Glove Concierge — confidential administrator vehicle intake profiles.
-- Safe, additive migration. Member Garage records and service history are preserved.

create table if not exists public.vehicle_admin_profiles (
  vehicle_id uuid primary key references public.vehicles(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  profile jsonb not null default '{}'::jsonb,
  profile_version integer not null default 1 check (profile_version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists vehicle_admin_profiles_user_idx
  on public.vehicle_admin_profiles (user_id, updated_at desc);

create or replace function public.validate_vehicle_admin_profile_owner()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.vehicles vehicle
    where vehicle.id = new.vehicle_id and vehicle.user_id = new.user_id
  ) then
    raise exception 'The confidential vehicle profile must use the vehicle owner.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists validate_vehicle_admin_profile_before_write on public.vehicle_admin_profiles;
create trigger validate_vehicle_admin_profile_before_write
  before insert or update of vehicle_id, user_id on public.vehicle_admin_profiles
  for each row execute function public.validate_vehicle_admin_profile_owner();

alter table public.vehicle_admin_profiles enable row level security;

-- These records contain confidential service operations, insurance, coverage,
-- access instructions, and internal notes. They are intentionally unavailable
-- to anonymous and authenticated member clients. Netlify administrator
-- functions use the Supabase service role and retain access.
revoke all on public.vehicle_admin_profiles from anon, authenticated;
grant all on public.vehicle_admin_profiles to service_role;
revoke all on function public.validate_vehicle_admin_profile_owner() from public, anon, authenticated;

