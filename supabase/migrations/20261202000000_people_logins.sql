-- People logins, Manager invitations and roles, the e-mail copy and sign-in slow-down
-- (D-059, D-068, D-126, D-128, D-150, D-151, D-164).
--
-- * The People Better Auth instance keeps its tables in their own schema, people.
--   Better Auth runs as hoa_people_auth, which can touch nothing outside it.
-- * hoa_app (the Workspace and Public Site) cannot read password hashes, sessions or
--   second factors. It creates logins and reads people only through functions here.
-- * Roles are held per Association: manager_role is Association-scoped under
--   row-level security like every other Association table.

------------------------------------------------------------------------------
-- The People schema and its role
------------------------------------------------------------------------------

create schema people;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'hoa_people_auth') then
    create role hoa_people_auth nologin;
  end if;
end
$$;

-- Like hoa_app, Better Auth's connection switches to this role in each transaction.
grant hoa_people_auth to postgres;

grant usage on schema people to hoa_people_auth;
grant usage on schema people to hoa_app;

alter default privileges for role postgres in schema people
  revoke all on tables from anon, authenticated, service_role, public;
alter default privileges for role postgres in schema people
  revoke all on functions from anon, authenticated, service_role, public;

------------------------------------------------------------------------------
-- Better Auth's tables (People instance, with the two-factor plugin)
------------------------------------------------------------------------------

-- One login per person (D-059, D-068).
create table people."user" (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  -- Kept lower-case, so one address is one login.
  email text not null unique check (email = lower(email) and email like '%_@_%'),
  email_verified boolean not null default false,
  image text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  two_factor_enabled boolean not null default false,
  -- Recorded at acceptance, never verified and never shown to Parcel Owners (D-068).
  cam_licence_number text check (btrim(cam_licence_number) <> ''),
  -- A fictional demo person such as Dana Whitfield: an actor only, never a session (D-150).
  sign_in_disabled boolean not null default false
);

create table people.session (
  id uuid primary key default gen_random_uuid(),
  expires_at timestamptz not null,
  token text not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  ip_address text,
  user_agent text,
  user_id uuid not null references people."user" (id)
);

create index session_by_user on people.session (user_id);

create table people.account (
  id uuid primary key default gen_random_uuid(),
  account_id text not null,
  provider_id text not null,
  user_id uuid not null references people."user" (id),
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

create index account_by_user on people.account (user_id);

-- Short-lived values: password-reset tokens and pending two-factor challenges.
create table people.verification (
  id uuid primary key default gen_random_uuid(),
  identifier text not null,
  value text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index verification_by_identifier on people.verification (identifier);

-- The TOTP secret and backup codes, both encrypted by Better Auth.
create table people.two_factor (
  id uuid primary key default gen_random_uuid(),
  secret text not null,
  backup_codes text not null,
  user_id uuid not null unique references people."user" (id),
  verified boolean not null default true,
  -- Better Auth's own lockout is switched off (D-126: slow down, never lock), but
  -- the plugin still expects these columns.
  failed_verification_count integer not null default 0,
  locked_until timestamptz
);

-- Better Auth deletes only what is spent: a signed-out session, a used reset
-- token, a finished two-factor challenge. These are credentials, not records, so
-- D-122's no-delete rule is kept for every record and the audit log.
grant select, insert, update on people."user", people.session, people.account,
  people.verification, people.two_factor to hoa_people_auth;
grant delete on people.session, people.verification to hoa_people_auth;

------------------------------------------------------------------------------
-- Logins as hoa_app sees them: only through these functions
------------------------------------------------------------------------------

-- The login an address belongs to, if any. Never returns secrets.
create function people.login_for_email(p_email text)
  returns table (id uuid, name text, email text, sign_in_disabled boolean)
  language sql stable
  security definer
  set search_path = ''
as $$
  select u.id, u.name, u.email, u.sign_in_disabled
  from people."user" u
  where u.email = lower(btrim(p_email))
$$;

-- A person's name and address, for labels and audit entries.
create function people.person(p_id uuid)
  returns table (id uuid, name text, email text, sign_in_disabled boolean)
  language sql stable
  security definer
  set search_path = ''
as $$
  select u.id, u.name, u.email, u.sign_in_disabled from people."user" u where u.id = p_id
$$;

-- Creates a login with a password, hashed by Better Auth's own hasher before it
-- gets here. Only a Manager invitation's acceptance calls it.
create function people.create_login(
  p_id uuid,
  p_name text,
  p_email text,
  p_cam_licence_number text,
  p_password_hash text,
  p_now timestamptz
) returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
begin
  insert into people."user" (id, name, email, cam_licence_number, created_at, updated_at)
  values (p_id, btrim(p_name), lower(btrim(p_email)), p_cam_licence_number, p_now, p_now);
  insert into people.account (account_id, provider_id, user_id, password, created_at, updated_at)
  values (p_id::text, 'credential', p_id, p_password_hash, p_now, p_now);
end
$$;

-- Records a fictional demo person who can never sign in (D-150): no password, and
-- sign-in disabled, which the session hook refuses.
create function people.create_fictional_person(p_id uuid, p_name text, p_email text, p_now timestamptz)
  returns void
  language sql
  security definer
  set search_path = ''
as $$
  insert into people."user" (id, name, email, sign_in_disabled, created_at, updated_at)
  values (p_id, btrim(p_name), lower(btrim(p_email)), true, p_now, p_now)
$$;

revoke all on function people.login_for_email(text) from public;
revoke all on function people.person(uuid) from public;
revoke all on function people.create_login(uuid, text, text, text, text, timestamptz) from public;
revoke all on function people.create_fictional_person(uuid, text, text, timestamptz) from public;
grant execute on function people.login_for_email(text) to hoa_app;
grant execute on function people.person(uuid) to hoa_app;
grant execute on function people.create_login(uuid, text, text, text, text, timestamptz) to hoa_app;
grant execute on function people.create_fictional_person(uuid, text, text, timestamptz) to hoa_app;

------------------------------------------------------------------------------
-- Attempts at sign-in, password reset and invitation acceptance (D-126)
------------------------------------------------------------------------------

-- Insert-only. Failures slow the next attempt from the same place; nothing here
-- ever stops a login from working.
create table people.attempt (
  id bigint generated always as identity primary key,
  -- A hash of what was attempted and from where, never the address itself.
  key_hash text not null,
  attempted_at timestamptz not null,
  succeeded boolean not null
);

create index attempt_by_key on people.attempt (key_hash, attempted_at desc, id desc);

grant select, insert on people.attempt to hoa_app;

------------------------------------------------------------------------------
-- Actors: a person acting for themselves (accepting an invitation)
------------------------------------------------------------------------------

alter table public.audit_log drop constraint audit_log_actor_kind_check;
alter table public.audit_log add constraint audit_log_actor_kind_check
  check (actor_kind in ('staff', 'manager', 'person'));

------------------------------------------------------------------------------
-- Manager invitations (D-068)
------------------------------------------------------------------------------

-- Insert-only. A resend is a new invitation for the same address; only the newest
-- for an address can be accepted, and only before it expires. Acceptance is the
-- manager_role row that names it.
create table public.manager_invitation (
  id uuid primary key default gen_random_uuid(),
  association_id uuid not null references public.association (id),
  email text not null check (email = lower(email) and email like '%_@_%'),
  -- SHA-256 of the link's token; the token itself is only ever in the e-mail.
  token_hash text not null unique,
  invited_at timestamptz not null,
  expires_at timestamptz not null check (expires_at > invited_at),
  -- Insertion order: breaks ties between invitations sent at the same instant.
  sequence bigint generated always as identity
);

create index manager_invitation_by_email
  on public.manager_invitation (association_id, email, invited_at desc, sequence desc);

alter table public.manager_invitation enable row level security;

create policy manager_invitation_in_scope on public.manager_invitation
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.manager_invitation to hoa_app;

-- Which Association an invitation link is for. The link is the credential, so
-- this looks across Associations; it returns only the id, and the caller then
-- scopes to it.
create function public.association_id_for_invitation(p_token_hash text) returns uuid
  language sql stable
  security definer
  set search_path = ''
as $$
  select association_id from public.manager_invitation where token_hash = p_token_hash
$$;

revoke all on function public.association_id_for_invitation(text) from public;
grant execute on function public.association_id_for_invitation(text) to hoa_app;

------------------------------------------------------------------------------
-- Manager roles, held per Association (D-067, D-068)
------------------------------------------------------------------------------

create table public.manager_role (
  id uuid primary key default gen_random_uuid(),
  association_id uuid not null references public.association (id),
  person_id uuid not null references people."user" (id),
  granted_at timestamptz not null,
  -- The invitation accepted; null only for a fictional demo Manager (D-150).
  invitation_id uuid unique references public.manager_invitation (id),
  unique (association_id, person_id)
);

alter table public.manager_role enable row level security;

create policy manager_role_in_scope on public.manager_role
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.manager_role to hoa_app;

-- The Associations a person manages, for the picker and the header switcher.
create function public.managed_associations(p_person_id uuid)
  returns table (id uuid, legal_name text, display_name text, demo boolean)
  language sql stable
  security definer
  set search_path = ''
as $$
  select a.id, a.legal_name, a.display_name, a.demo
  from public.manager_role r
  join public.association a on a.id = r.association_id
  where r.person_id = p_person_id
  order by coalesce(a.display_name, a.legal_name), a.id
$$;

revoke all on function public.managed_associations(uuid) from public;
grant execute on function public.managed_associations(uuid) to hoa_app;

------------------------------------------------------------------------------
-- The app's copy of every e-mail (D-128, D-151)
------------------------------------------------------------------------------

-- Insert-only. Written in the same transaction as the change that sends it, then
-- delivered after commit. One-time links are replaced in the copy, so the copy
-- can never be used to accept an invitation or reset a password.
create table public.email_message (
  id uuid primary key default gen_random_uuid(),
  -- Null for a message that belongs to no Association, such as a password reset.
  association_id uuid references public.association (id),
  created_at timestamptz not null,
  kind text not null check (btrim(kind) <> ''),
  recipients text[] not null check (cardinality(recipients) > 0),
  subject text not null check (btrim(subject) <> ''),
  body text not null,
  -- Why it was never handed to the mail service: 'demonstration' (D-151).
  withheld text check (withheld in ('demonstration'))
);

create index email_message_by_association on public.email_message (association_id, created_at);

alter table public.email_message enable row level security;

-- A transaction scoped to an Association sees its messages; one scoped to none
-- sees only the messages that belong to none.
create policy email_message_in_scope on public.email_message
  for all to hoa_app
  using (association_id is not distinct from public.current_association_id())
  with check (association_id is not distinct from public.current_association_id());

grant select, insert on public.email_message to hoa_app;

-- Each hand-over to the mail service and its outcome. Insert-only.
create table public.email_delivery (
  id bigint generated always as identity primary key,
  message_id uuid not null references public.email_message (id),
  association_id uuid references public.association (id),
  attempted_at timestamptz not null,
  outcome text not null check (outcome in ('sent', 'failed')),
  -- The mail service's id for the message, or why it failed.
  detail text
);

create index email_delivery_by_message on public.email_delivery (message_id, attempted_at desc, id desc);

alter table public.email_delivery enable row level security;

create policy email_delivery_in_scope on public.email_delivery
  for all to hoa_app
  using (association_id is not distinct from public.current_association_id())
  with check (association_id is not distinct from public.current_association_id());

grant select, insert on public.email_delivery to hoa_app;

------------------------------------------------------------------------------
-- Belt and braces, as in the foundation
------------------------------------------------------------------------------

revoke delete, truncate on all tables in schema public from hoa_app;
revoke delete, truncate on all tables in schema people from hoa_app;
revoke truncate on all tables in schema people from hoa_people_auth;
revoke all on all tables in schema public from anon, authenticated, service_role;
revoke all on all tables in schema people from anon, authenticated, service_role, public;
revoke all on all sequences in schema public from anon, authenticated, service_role;
