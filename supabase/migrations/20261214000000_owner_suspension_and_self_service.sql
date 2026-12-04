-- Suspending an Owner Area login, resetting an owner's second factor, and an
-- owner changing their own login e-mail (D-060, D-062, D-126).
--
-- * A suspension belongs to a login in one Association, with the Manager's reason.
--   Lifting it is recorded on the same row; nothing is deleted (D-060, D-122).
--   Whether a login has access is still worked out on every request: a login
--   with an unlifted suspension has none.
-- * hoa_app cannot touch second factors or login e-mails. It resets an owner's
--   factor and applies a confirmed e-mail change only through the functions
--   here, each of which checks the login has Owner Area access in the
--   Association the transaction is scoped to.

------------------------------------------------------------------------------
-- Suspensions (D-060)
------------------------------------------------------------------------------

create table public.owner_login_suspension (
  id uuid primary key default gen_random_uuid(),
  association_id uuid not null references public.association (id),
  person_id uuid not null references people."user" (id),
  suspended_at timestamptz not null,
  reason text not null check (btrim(reason) <> ''),
  lifted_at timestamptz check (lifted_at >= suspended_at),
  lift_reason text check (btrim(lift_reason) <> ''),
  constraint owner_login_suspension_lift_has_reason check ((lifted_at is null) = (lift_reason is null))
);

-- At most one suspension in force per login and Association.
create unique index owner_login_suspension_one_in_force
  on public.owner_login_suspension (association_id, person_id) where lifted_at is null;
create index owner_login_suspension_by_person
  on public.owner_login_suspension (association_id, person_id, suspended_at desc);

alter table public.owner_login_suspension enable row level security;

create policy owner_login_suspension_in_scope on public.owner_login_suspension
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.owner_login_suspension to hoa_app;
grant update (lifted_at, lift_reason) on public.owner_login_suspension to hoa_app;

------------------------------------------------------------------------------
-- Login e-mail changes (D-062)
------------------------------------------------------------------------------

-- Insert-only, but for the confirmation the function below records. An owner asks
-- in an Association's Owner Area; the link goes to the new address and opens on
-- the same Association's address. Only the newest request can be confirmed.
create table public.login_email_change (
  id uuid primary key default gen_random_uuid(),
  association_id uuid not null references public.association (id),
  person_id uuid not null references people."user" (id),
  new_email text not null check (new_email = lower(new_email) and new_email like '%_@_%'),
  -- SHA-256 of the link's token; the token itself is only ever in the e-mail.
  token_hash text not null unique,
  requested_at timestamptz not null,
  expires_at timestamptz not null check (expires_at > requested_at),
  confirmed_at timestamptz check (confirmed_at >= requested_at),
  -- Insertion order: breaks ties between requests made at the same instant.
  sequence bigint generated always as identity
);

create index login_email_change_by_person
  on public.login_email_change (association_id, person_id, requested_at desc, sequence desc);

alter table public.login_email_change enable row level security;

create policy login_email_change_in_scope on public.login_email_change
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.login_email_change to hoa_app;

-- Applies a confirmed request: the login's e-mail becomes the new address. Only
-- for a request in the Association the transaction is scoped to, not yet
-- confirmed, by a login with an Owner Area grant there. The caller has checked
-- that it is the newest and unexpired, and that the address is free.
create function people.confirm_login_email_change(p_request_id uuid, p_now timestamptz)
  returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_request public.login_email_change%rowtype;
begin
  select * into v_request
  from public.login_email_change
  where id = p_request_id
    and association_id = public.current_association_id()
    and confirmed_at is null;
  if not found then
    raise exception 'no unconfirmed login e-mail change % in this Association', p_request_id
      using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.owner_access
    where association_id = v_request.association_id and person_id = v_request.person_id
  ) then
    raise exception 'the login has no Owner Area grant in this Association' using errcode = '42501';
  end if;
  update people."user" set email = v_request.new_email, updated_at = p_now where id = v_request.person_id;
  update public.login_email_change set confirmed_at = p_now where id = v_request.id;
end
$$;

------------------------------------------------------------------------------
-- An owner's second factor, reset by a Manager (D-126)
------------------------------------------------------------------------------

-- Turns two-factor off for an owner's login, so they sign in with their password
-- and may enrol again. Only for a login with an Owner Area grant in the
-- Association the transaction is scoped to, and never for a login holding a
-- Manager role anywhere: Mercurius Staff reset those. Returns whether a factor
-- was on. The secret is a credential, not a record, so it goes, as when Better
-- Auth turns two-factor off itself.
create function people.reset_owner_second_factor(p_person_id uuid, p_now timestamptz)
  returns boolean
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_enabled boolean;
begin
  if not exists (
    select 1 from public.owner_access
    where association_id = public.current_association_id() and person_id = p_person_id
  ) then
    raise exception 'the login has no Owner Area grant in this Association' using errcode = '42501';
  end if;
  if exists (select 1 from public.manager_role where person_id = p_person_id) then
    raise exception 'a Manager''s second factor is reset by Mercurius Staff' using errcode = '42501';
  end if;
  select two_factor_enabled into v_enabled from people."user" where id = p_person_id;
  update people."user" set two_factor_enabled = false, updated_at = p_now where id = p_person_id;
  delete from people.two_factor where user_id = p_person_id;
  return coalesce(v_enabled, false);
end
$$;

-- Whether a login has an authenticator, for the Manager's view of an owner.
create function people.second_factor_enabled(p_person_id uuid)
  returns boolean
  language sql stable
  security definer
  set search_path = ''
as $$
  select coalesce((select two_factor_enabled from people."user" where id = p_person_id), false)
$$;

-- Whether a login holds a Manager role on any Association. A Manager's second
-- factor is reset only by Mercurius Staff (D-126).
create function public.holds_any_manager_role(p_person_id uuid)
  returns boolean
  language sql stable
  security definer
  set search_path = ''
as $$
  select exists (select 1 from public.manager_role where person_id = p_person_id)
$$;

revoke all on function people.confirm_login_email_change(uuid, timestamptz) from public;
revoke all on function people.reset_owner_second_factor(uuid, timestamptz) from public;
revoke all on function people.second_factor_enabled(uuid) from public;
revoke all on function public.holds_any_manager_role(uuid) from public;
grant execute on function people.confirm_login_email_change(uuid, timestamptz) to hoa_app;
grant execute on function people.reset_owner_second_factor(uuid, timestamptz) to hoa_app;
grant execute on function people.second_factor_enabled(uuid) to hoa_app;
grant execute on function public.holds_any_manager_role(uuid) to hoa_app;

------------------------------------------------------------------------------
-- As in the foundation: nothing here grants DELETE or TRUNCATE, and the API
-- roles hold nothing on these tables.
------------------------------------------------------------------------------

revoke delete, truncate on public.owner_login_suspension, public.login_email_change from hoa_app;
revoke all on public.owner_login_suspension, public.login_email_change from anon, authenticated, service_role;
