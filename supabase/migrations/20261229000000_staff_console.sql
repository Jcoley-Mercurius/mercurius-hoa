-- Staff logins and the Staff Console's database role (ADR-0001, D-063, D-114,
-- D-121, D-126, D-152).
--
-- * The Staff Better Auth instance keeps its tables in their own schema, staff.
--   Better Auth runs there as hoa_staff_auth, which can touch nothing outside it.
--   A staff identity is not a People login: manager_role and owner access name
--   people."user", so a staff identity can never hold either.
-- * The Staff Console runs as hoa_staff, which holds no privilege on any table.
--   It reads only the staff_console views of the D-063 setup facts, and writes
--   only through the staff_console functions. Each function writes its audit
--   entry, which the Manager reads as Mercurius activity, in the same transaction.

------------------------------------------------------------------------------
-- The roles
------------------------------------------------------------------------------

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'hoa_staff_auth') then
    create role hoa_staff_auth nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'hoa_staff') then
    create role hoa_staff nologin;
  end if;
end
$$;

-- Like hoa_app, each connection switches to these roles in each transaction.
grant hoa_staff_auth to postgres;
grant hoa_staff to postgres;

------------------------------------------------------------------------------
-- Staff logins (Staff Better Auth instance, with the two-factor plugin)
------------------------------------------------------------------------------

create schema staff;

grant usage on schema staff to hoa_staff_auth;
grant usage on schema staff to hoa_staff;
-- Only to call staff.create_fictional_member, below; it holds nothing on these tables.
grant usage on schema staff to hoa_app;

alter default privileges for role postgres in schema staff
  revoke all on tables from anon, authenticated, service_role, public;
alter default privileges for role postgres in schema staff
  revoke all on functions from anon, authenticated, service_role, public;

-- Only a Mercurius e-mail address signs in (D-126); the app holds the list of
-- Mercurius domains and checks it whenever a login is made or a session starts.
create table staff."user" (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  email text not null unique check (email = lower(email) and email like '%_@_%'),
  email_verified boolean not null default false,
  image text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  two_factor_enabled boolean not null default false,
  -- A fictional staff actor such as Morgan Reyes: an actor only, never a session (D-152).
  sign_in_disabled boolean not null default false
);

create table staff.session (
  id uuid primary key default gen_random_uuid(),
  expires_at timestamptz not null,
  token text not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  ip_address text,
  user_agent text,
  user_id uuid not null references staff."user" (id)
);

create index staff_session_by_user on staff.session (user_id);

create table staff.account (
  id uuid primary key default gen_random_uuid(),
  account_id text not null,
  provider_id text not null,
  user_id uuid not null references staff."user" (id),
  access_token text,
  refresh_token text,
  id_token text,
  access_token_expires_at timestamptz,
  refresh_token_expires_at timestamptz,
  scope text,
  password text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider_id, account_id)
);

create index staff_account_by_user on staff.account (user_id);

create table staff.verification (
  id uuid primary key default gen_random_uuid(),
  identifier text not null,
  value text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index staff_verification_by_identifier on staff.verification (identifier);

create table staff.two_factor (
  id uuid primary key default gen_random_uuid(),
  secret text not null,
  backup_codes text not null,
  user_id uuid not null unique references staff."user" (id),
  verified boolean not null default true,
  failed_verification_count integer not null default 0,
  locked_until timestamptz
);

-- As for People logins: Better Auth deletes only spent credentials.
grant select, insert, update on staff."user", staff.session, staff.account,
  staff.verification, staff.two_factor to hoa_staff_auth;
grant delete on staff.session, staff.verification to hoa_staff_auth;

-- Failed staff sign-ins slow the next attempt from the same place (D-126).
-- Insert-only, and kept apart from People attempts.
create table staff.attempt (
  id bigint generated always as identity primary key,
  key_hash text not null,
  attempted_at timestamptz not null,
  succeeded boolean not null
);

create index staff_attempt_by_key on staff.attempt (key_hash, attempted_at desc, id desc);

grant select, insert on staff.attempt to hoa_staff;

-- Makes a staff login with a password hashed by Better Auth's own hasher. Only
-- the operator's script calls it, as the database owner; no app role may.
create function staff.create_login(
  p_id uuid,
  p_name text,
  p_email text,
  p_password_hash text,
  p_now timestamptz
) returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
begin
  insert into staff."user" (id, name, email, created_at, updated_at)
  values (p_id, btrim(p_name), lower(btrim(p_email)), p_now, p_now);
  insert into staff.account (account_id, provider_id, user_id, password, created_at, updated_at)
  values (p_id::text, 'credential', p_id, p_password_hash, p_now, p_now);
end
$$;

revoke all on function staff.create_login(uuid, text, text, text, timestamptz) from public;

-- Records a fictional staff actor who can never sign in (D-152): no password, and
-- sign-in disabled, which the session hook refuses. The demo seed runs as the
-- Workspace role, so that role may call it; it does nothing if the actor exists.
create function staff.create_fictional_member(p_id uuid, p_name text, p_email text, p_now timestamptz)
  returns void
  language sql
  security definer
  set search_path = ''
as $$
  insert into staff."user" (id, name, email, sign_in_disabled, created_at, updated_at)
  values (p_id, btrim(p_name), lower(btrim(p_email)), true, p_now, p_now)
  on conflict (id) do nothing
$$;

revoke all on function staff.create_fictional_member(uuid, text, text, timestamptz) from public;
grant execute on function staff.create_fictional_member(uuid, text, text, timestamptz) to hoa_app;

------------------------------------------------------------------------------
-- The Staff Console's views: setup facts only (D-063)
------------------------------------------------------------------------------

create schema staff_console;

grant usage on schema staff_console to hoa_staff;

alter default privileges for role postgres in schema staff_console
  revoke all on tables from anon, authenticated, service_role, public;
alter default privileges for role postgres in schema staff_console
  revoke all on functions from anon, authenticated, service_role, public;

-- These views run with their owner's rights, so they read across Associations.
-- Each exposes only the columns named here, never a table.

-- Names, county, address, demo flag and live status.
create view staff_console.association_setup as
select
  a.id,
  a.created_at,
  a.legal_name,
  a.display_name,
  a.county,
  a.subdomain,
  a.demo,
  case (
    select e.change
    from public.site_status_event e
    where e.association_id = a.id
    order by e.occurred_at desc, e.sequence desc
    limit 1
  )
    when 'launched' then 'live'
    when 'taken_offline' then 'offline'
    else 'not_launched'
  end as site_status
from public.association a;

-- Each Association's Managers, by name and login address.
create view staff_console.association_manager as
select r.association_id, r.person_id, u.name, u.email, r.granted_at
from public.manager_role r
join people."user" u on u.id = r.person_id;

-- Manager invitations, with whether each was accepted or replaced by a newer one.
create view staff_console.manager_invitation as
select
  i.id,
  i.association_id,
  i.email,
  i.invited_at,
  i.expires_at,
  exists (select 1 from public.manager_role r where r.invitation_id = i.id) as accepted,
  exists (
    select 1 from public.manager_invitation later
    where later.association_id = i.association_id
      and later.email = i.email
      and later.sequence > i.sequence
  ) as replaced
from public.manager_invitation i;

-- Mercurius Staff, for resetting one another's second factor (D-126).
create view staff_console.staff_member as
select u.id, u.name, u.email, u.two_factor_enabled, u.sign_in_disabled, u.created_at
from staff."user" u;

grant select on staff_console.association_setup, staff_console.association_manager,
  staff_console.manager_invitation, staff_console.staff_member to hoa_staff;

------------------------------------------------------------------------------
-- The Staff Console's functions: every write, each with its audit entry
------------------------------------------------------------------------------

-- The acting staff member's name for the audit entry. Refuses anyone who isn't one.
create function staff_console.acting_staff_name(p_staff_id uuid) returns text
  language plpgsql stable
  security definer
  set search_path = ''
as $$
declare
  v_name text;
begin
  select u.name into v_name from staff."user" u where u.id = p_staff_id;
  if v_name is null then
    raise exception 'Only Mercurius Staff act in the Staff Console' using errcode = 'insufficient_privilege';
  end if;
  return v_name;
end
$$;

revoke all on function staff_console.acting_staff_name(uuid) from public;

-- An ISO 8601 instant in UTC, as the app writes them in audit details.
create function staff_console.iso_instant(p_at timestamptz) returns text
  language sql immutable
  set search_path = ''
as $$
  select to_char(p_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
$$;

revoke all on function staff_console.iso_instant(timestamptz) from public;

-- Creates an Association (D-063). The app has checked the legal name, county,
-- time zone and subdomain against its rules; the table's own checks back them.
create function staff_console.create_association(
  p_staff_id uuid,
  p_now timestamptz,
  p_association_id uuid,
  p_legal_name text,
  p_county text,
  p_time_zone text,
  p_subdomain text,
  p_demo boolean
) returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text := staff_console.acting_staff_name(p_staff_id);
begin
  insert into public.association (id, created_at, legal_name, county, time_zone, subdomain, demo)
  values (p_association_id, p_now, btrim(p_legal_name), p_county, p_time_zone, p_subdomain, p_demo);

  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values (
    p_association_id, p_now, 'staff', p_staff_id, v_staff_name, 'association.create',
    jsonb_build_object(
      'legalName', btrim(p_legal_name), 'county', p_county, 'timeZone', p_time_zone,
      'subdomain', p_subdomain, 'demo', p_demo
    )
  );
end
$$;

-- What a Manager invitation's e-mail needs to say, and whether it can be sent:
-- the Association's name, time zone and demo flag, and the address's login.
create function staff_console.manager_invitation_facts(p_association_id uuid, p_email text)
  returns table (
    association_name text,
    time_zone text,
    demo boolean,
    has_login boolean,
    already_manager boolean,
    fictional_person boolean
  )
  language sql stable
  security definer
  set search_path = ''
as $$
  select
    coalesce(a.display_name, a.legal_name),
    a.time_zone,
    a.demo,
    u.id is not null,
    coalesce(exists (
      select 1 from public.manager_role r where r.association_id = a.id and r.person_id = u.id
    ), false),
    coalesce(u.sign_in_disabled, false)
  from public.association a
  left join people."user" u on u.email = lower(btrim(p_email))
  where a.id = p_association_id
$$;

-- Invites a Manager (D-068) as 02's flow does: an insert-only invitation keyed by
-- the hash of its link's token, and the copy of its e-mail with the one-time link
-- left out. Returns the message to deliver, or null when it is withheld (D-151).
create function staff_console.invite_manager(
  p_staff_id uuid,
  p_now timestamptz,
  p_association_id uuid,
  p_email text,
  p_token_hash text,
  p_expires_at timestamptz,
  p_subject text,
  p_body text,
  p_withheld boolean
) returns table (invitation_id uuid, message_id uuid)
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text := staff_console.acting_staff_name(p_staff_id);
  v_email text := lower(btrim(p_email));
  v_invitation_id uuid;
  v_message_id uuid;
begin
  if not exists (select 1 from public.association a where a.id = p_association_id) then
    raise exception 'There is no such Association' using errcode = 'no_data_found';
  end if;
  if exists (
    select 1 from public.manager_role r join people."user" u on u.id = r.person_id
    where r.association_id = p_association_id and u.email = v_email
  ) then
    raise exception '% is already a Manager of this Association', v_email using errcode = 'unique_violation';
  end if;
  if exists (select 1 from people."user" u where u.email = v_email and u.sign_in_disabled) then
    raise exception '% belongs to a fictional demo person', v_email using errcode = 'check_violation';
  end if;

  insert into public.manager_invitation (association_id, email, token_hash, invited_at, expires_at)
  values (p_association_id, v_email, p_token_hash, p_now, p_expires_at)
  returning id into v_invitation_id;

  insert into public.email_message (association_id, created_at, kind, recipients, subject, body, withheld)
  values (
    p_association_id, p_now, 'manager_invitation', array[v_email], p_subject, p_body,
    case when p_withheld then 'demonstration' end
  )
  returning id into v_message_id;

  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values (
    p_association_id, p_now, 'staff', p_staff_id, v_staff_name, 'manager.invite',
    jsonb_build_object(
      'email', v_email, 'invitationId', v_invitation_id,
      'expiresAt', staff_console.iso_instant(p_expires_at)
    )
  );

  return query select v_invitation_id, case when p_withheld then null else v_message_id end;
end
$$;

-- Records the hand-over of a staff-sent message to the mail service. Not a change
-- to any Association's records, so it writes no audit entry.
create function staff_console.record_email_delivery(
  p_message_id uuid,
  p_attempted_at timestamptz,
  p_outcome text,
  p_detail text
) returns void
  language sql
  security definer
  set search_path = ''
as $$
  insert into public.email_delivery (message_id, association_id, attempted_at, outcome, detail)
  select m.id, m.association_id, p_attempted_at, p_outcome, p_detail
  from public.email_message m
  where m.id = p_message_id and m.kind = 'manager_invitation'
$$;

-- Resets another staff member's second factor (D-126): their authenticator and
-- backup codes are removed and every session ends, so they enrol again at their
-- next sign-in. Nobody resets their own.
create function staff_console.reset_staff_second_factor(p_staff_id uuid, p_now timestamptz, p_member_id uuid)
  returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text := staff_console.acting_staff_name(p_staff_id);
  v_member staff."user";
begin
  if p_member_id = p_staff_id then
    raise exception 'Nobody resets their own second factor' using errcode = 'insufficient_privilege';
  end if;
  select * into v_member from staff."user" u where u.id = p_member_id;
  if v_member.id is null then
    raise exception 'There is no such staff member' using errcode = 'no_data_found';
  end if;
  if v_member.sign_in_disabled then
    raise exception '% is a fictional staff actor, who can''t sign in', v_member.name using errcode = 'check_violation';
  end if;

  delete from staff.two_factor where user_id = p_member_id;
  delete from staff.session where user_id = p_member_id;
  update staff."user" set two_factor_enabled = false, updated_at = p_now where id = p_member_id;

  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values (
    null, p_now, 'staff', p_staff_id, v_staff_name, 'staff.reset_second_factor',
    jsonb_build_object('staffMemberId', v_member.id, 'name', v_member.name, 'email', v_member.email)
  );
end
$$;

revoke all on function staff_console.create_association(uuid, timestamptz, uuid, text, text, text, text, boolean) from public;
revoke all on function staff_console.manager_invitation_facts(uuid, text) from public;
revoke all on function staff_console.invite_manager(uuid, timestamptz, uuid, text, text, timestamptz, text, text, boolean) from public;
revoke all on function staff_console.record_email_delivery(uuid, timestamptz, text, text) from public;
revoke all on function staff_console.reset_staff_second_factor(uuid, timestamptz, uuid) from public;

grant execute on function staff_console.create_association(uuid, timestamptz, uuid, text, text, text, text, boolean) to hoa_staff;
grant execute on function staff_console.manager_invitation_facts(uuid, text) to hoa_staff;
grant execute on function staff_console.invite_manager(uuid, timestamptz, uuid, text, text, timestamptz, text, text, boolean) to hoa_staff;
grant execute on function staff_console.record_email_delivery(uuid, timestamptz, text, text) to hoa_staff;
grant execute on function staff_console.reset_staff_second_factor(uuid, timestamptz, uuid) to hoa_staff;

------------------------------------------------------------------------------
-- Belt and braces: the Staff Console role holds nothing on any table, and no
-- role used by the app can delete or truncate a record.
------------------------------------------------------------------------------

revoke all on all tables in schema public from hoa_staff, hoa_staff_auth;
revoke all on all tables in schema people from hoa_staff, hoa_staff_auth;
revoke all on all sequences in schema public from hoa_staff, hoa_staff_auth;
revoke truncate on all tables in schema staff from hoa_staff_auth;
revoke all on all tables in schema staff from anon, authenticated, service_role, public;
revoke all on all tables in schema staff_console from anon, authenticated, service_role, public;
