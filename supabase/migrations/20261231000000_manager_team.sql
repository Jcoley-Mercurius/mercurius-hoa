-- The Manager team, changes of Management Firm and Manager second-factor resets
-- (D-067, D-068, D-114, D-121, D-122, D-126).
--
-- * A Manager is removed by an insert-only manager_removal row; the manager_role
--   row stays, so their name stays on their history. Every check of who manages
--   an Association reads current_manager_role, so a removed Manager loses access
--   at once. A removed Manager may be invited again, which grants a new role.
-- * An Association never loses its last Manager to another Manager's removal.
--   Only a change of Management Firm, made by Mercurius Staff on a director's
--   written instruction, removes every Manager: the incoming one is invited.
-- * Invitations sent before a change of Management Firm are withdrawn by it, so
--   nobody the outgoing firm invited can accept after it has gone.
-- * Mercurius Staff reset a Manager's lost second factor after a phone check;
--   the reset is Mercurius activity on every Association the Manager manages.

------------------------------------------------------------------------------
-- The manager team's lock
------------------------------------------------------------------------------

-- Changes to one Association's Managers are made one at a time, so two Managers
-- can't remove each other at once and leave none.
create function public.lock_manager_team(p_association_id uuid) returns void
  language sql
  security definer
  set search_path = ''
as $$
  select pg_advisory_xact_lock(hashtext('mercurius-hoa manager team ' || p_association_id::text))
$$;

revoke all on function public.lock_manager_team(uuid) from public;
grant execute on function public.lock_manager_team(uuid) to hoa_app;

------------------------------------------------------------------------------
-- Changes of Management Firm (D-067)
------------------------------------------------------------------------------

-- Insert-only. Written only by the Staff Console's function; Managers read it.
create table public.management_firm_change (
  id uuid primary key default gen_random_uuid(),
  association_id uuid not null references public.association (id),
  changed_at timestamptz not null,
  -- The director whose written instruction it was, and the instruction itself.
  authorising_director text not null check (btrim(authorising_director) <> ''),
  instruction_file_id uuid not null,
  outgoing_firm_name text,
  incoming_firm_name text not null check (btrim(incoming_firm_name) <> ''),
  -- The incoming Manager's invitation, sent in the same transaction.
  incoming_invitation_id uuid not null unique references public.manager_invitation (id),
  recorded_by_staff_id uuid not null,
  foreign key (association_id, instruction_file_id) references public.stored_file (association_id, id)
);

create index management_firm_change_by_association
  on public.management_firm_change (association_id, changed_at desc);

alter table public.management_firm_change enable row level security;

create policy management_firm_change_in_scope on public.management_firm_change
  for select to hoa_app
  using (association_id = public.current_association_id());

grant select on public.management_firm_change to hoa_app;

------------------------------------------------------------------------------
-- Removing a Manager (D-067)
------------------------------------------------------------------------------

-- Lets a removal require that its role belongs to the same Association.
alter table public.manager_role add constraint manager_role_association_id_id_key unique (association_id, id);

-- Insert-only: a removal is never undone. Inviting the person again grants a new role.
create table public.manager_removal (
  manager_role_id uuid primary key,
  association_id uuid not null references public.association (id),
  removed_at timestamptz not null,
  reason text not null check (btrim(reason) <> ''),
  -- The change of Management Firm that removed them, if it was one.
  firm_change_id uuid references public.management_firm_change (id),
  foreign key (association_id, manager_role_id) references public.manager_role (association_id, id)
);

alter table public.manager_removal enable row level security;

create policy manager_removal_in_scope on public.manager_removal
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

-- Like every other Association table, refused once the Association has left (D-073).
create policy manager_removal_not_read_only_insert on public.manager_removal
  as restrictive for insert to hoa_app
  with check (not public.association_read_only(association_id));
create policy manager_removal_not_read_only_update on public.manager_removal
  as restrictive for update to hoa_app
  using (not public.association_read_only(association_id))
  with check (not public.association_read_only(association_id));

grant select, insert on public.manager_removal to hoa_app;

-- The Manager roles still held. It runs with the reader's rights, so row-level
-- security scopes it as it does the tables.
create view public.current_manager_role with (security_invoker = true) as
select r.id, r.association_id, r.person_id, r.granted_at, r.invitation_id
from public.manager_role r
where not exists (select 1 from public.manager_removal m where m.manager_role_id = r.id);

revoke all on public.current_manager_role from public, anon, authenticated, service_role;
grant select on public.current_manager_role to hoa_app;

-- A person holds at most one current role per Association. The old unique key
-- would stop a removed Manager being invited back, so a trigger keeps it instead.
alter table public.manager_role drop constraint manager_role_association_id_person_id_key;

create index manager_role_by_person on public.manager_role (association_id, person_id);

-- It runs with the inserter's rights, so it sees only roles row-level security
-- lets them see: a role inserted outside their Association is refused by that,
-- never answered with what this finds there.
create function public.refuse_second_current_manager_role() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  perform public.lock_manager_team(new.association_id);
  if exists (
    select 1 from public.manager_role r
    where r.association_id = new.association_id
      and r.person_id = new.person_id
      and not exists (select 1 from public.manager_removal m where m.manager_role_id = r.id)
  ) then
    raise exception 'The person is already a Manager of this Association' using errcode = 'unique_violation';
  end if;
  return new;
end
$$;

revoke all on function public.refuse_second_current_manager_role() from public;

create trigger manager_role_one_current
  before insert on public.manager_role
  for each row execute function public.refuse_second_current_manager_role();

------------------------------------------------------------------------------
-- Every check of who manages an Association reads current roles only
------------------------------------------------------------------------------

create or replace function public.managed_associations(p_person_id uuid)
  returns table (id uuid, legal_name text, display_name text, demo boolean)
  language sql stable
  security definer
  set search_path = ''
as $$
  select a.id, a.legal_name, a.display_name, a.demo
  from public.current_manager_role r
  join public.association a on a.id = r.association_id
  where r.person_id = p_person_id
  order by coalesce(a.display_name, a.legal_name), a.id
$$;

create or replace function public.holds_any_manager_role(p_person_id uuid)
  returns boolean
  language sql stable
  security definer
  set search_path = ''
as $$
  select exists (select 1 from public.current_manager_role where person_id = p_person_id)
$$;

-- A removed Manager who owns a parcel is an owner like any other: a Manager may
-- reset their second factor.
create or replace function people.reset_owner_second_factor(p_person_id uuid, p_now timestamptz)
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
  if exists (select 1 from public.current_manager_role where person_id = p_person_id) then
    raise exception 'a Manager''s second factor is reset by Mercurius Staff' using errcode = '42501';
  end if;
  select two_factor_enabled into v_enabled from people."user" where id = p_person_id;
  update people."user" set two_factor_enabled = false, updated_at = p_now where id = p_person_id;
  delete from people.two_factor where user_id = p_person_id;
  return coalesce(v_enabled, false);
end
$$;

------------------------------------------------------------------------------
-- Invitations withdrawn by a change of Management Firm
------------------------------------------------------------------------------

-- Whether a change of Management Firm since an invitation was sent has withdrawn
-- it. The change's own invitation to the incoming Manager is not withdrawn by it.
create function public.manager_invitation_withdrawn(p_invitation_id uuid) returns boolean
  language sql stable
  security definer
  set search_path = ''
as $$
  select exists (
    select 1
    from public.manager_invitation i
    join public.management_firm_change f on f.association_id = i.association_id
    where i.id = p_invitation_id
      and f.changed_at >= i.invited_at
      and f.incoming_invitation_id <> i.id
  )
$$;

revoke all on function public.manager_invitation_withdrawn(uuid) from public;
grant execute on function public.manager_invitation_withdrawn(uuid) to hoa_app;

------------------------------------------------------------------------------
-- The Staff Console's views
------------------------------------------------------------------------------

-- The setup facts gain the Management Firm's name and telephone: the contact on
-- file that staff phone before resetting a Manager's second factor (D-126).
create or replace view staff_console.association_setup as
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
  end as site_status,
  d.domain as own_domain,
  d.configured as own_domain_configured,
  d.dns_records as own_domain_dns_records,
  d.connected_at as own_domain_connected_at,
  l.left_at,
  l.authorising_director as left_authorising_director,
  l.written_instruction as left_written_instruction,
  a.firm_name,
  a.firm_phone
from public.association a
left join public.own_domain_current d on d.association_id = a.id
left join public.association_departure l on l.association_id = a.id;

-- Only current Managers, with whether each has an authenticator to reset. The
-- views below spell out what current_manager_role and manager_invitation_withdrawn
-- say, since the Staff Console role may use neither.
create or replace view staff_console.association_manager as
select r.association_id, r.person_id, u.name, u.email, r.granted_at, u.two_factor_enabled
from public.manager_role r
join people."user" u on u.id = r.person_id
where not exists (select 1 from public.manager_removal m where m.manager_role_id = r.id);

-- Invitations also say whether a change of Management Firm withdrew them.
create or replace view staff_console.manager_invitation as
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
  ) as replaced,
  exists (
    select 1 from public.management_firm_change f
    where f.association_id = i.association_id
      and f.changed_at >= i.invited_at
      and f.incoming_invitation_id <> i.id
  ) as withdrawn
from public.manager_invitation i;

-- Each change of Management Firm, with its instruction file's name.
create view staff_console.management_firm_change as
select
  f.id,
  f.association_id,
  f.changed_at,
  f.authorising_director,
  s.file_name as instruction_file_name,
  f.outgoing_firm_name,
  f.incoming_firm_name,
  i.email as incoming_manager_email
from public.management_firm_change f
join public.stored_file s on s.id = f.instruction_file_id
join public.manager_invitation i on i.id = f.incoming_invitation_id;

grant select on staff_console.management_firm_change to hoa_staff;

------------------------------------------------------------------------------
-- The Staff Console's functions
------------------------------------------------------------------------------

create or replace function staff_console.manager_invitation_facts(p_association_id uuid, p_email text)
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
      select 1 from public.current_manager_role r where r.association_id = a.id and r.person_id = u.id
    ), false),
    coalesce(u.sign_in_disabled, false)
  from public.association a
  left join people."user" u on u.email = lower(btrim(p_email))
  where a.id = p_association_id
$$;

create or replace function staff_console.invite_manager(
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
  perform staff_console.refuse_if_left(p_association_id);
  if exists (
    select 1 from public.current_manager_role r join people."user" u on u.id = r.person_id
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

-- Records a change of Management Firm on a director's written instruction
-- (D-067): the instruction file is kept, every current Manager is removed, the
-- firm's name and contact are replaced and the incoming Manager is invited, all
-- in one transaction with one Mercurius activity entry. Invitations sent before
-- it are withdrawn. The app has already moved the file into records and checked
-- its type and size; this records it. Returns the invitation and the message to
-- deliver, or a null message when it is withheld (D-151).
create function staff_console.change_management_firm(
  p_staff_id uuid,
  p_now timestamptz,
  p_association_id uuid,
  p_authorising_director text,
  p_file_id uuid,
  p_file_storage_key text,
  p_file_content_type text,
  p_file_size_bytes bigint,
  p_file_sha256 text,
  p_file_name text,
  p_firm_name text,
  p_firm_address text,
  p_firm_phone text,
  p_firm_email text,
  p_manager_email text,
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
  v_director text := btrim(p_authorising_director);
  v_email text := lower(btrim(p_manager_email));
  v_old public.association;
  v_change_id uuid := gen_random_uuid();
  v_invitation_id uuid;
  v_message_id uuid;
  v_removed jsonb;
begin
  perform staff_console.refuse_if_left(p_association_id);
  perform public.lock_manager_team(p_association_id);
  if exists (
    select 1 from public.current_manager_role r join people."user" u on u.id = r.person_id
    where r.association_id = p_association_id and u.email = v_email
  ) then
    raise exception '% is already a Manager of this Association', v_email using errcode = 'unique_violation';
  end if;
  if exists (select 1 from people."user" u where u.email = v_email and u.sign_in_disabled) then
    raise exception '% belongs to a fictional demo person', v_email using errcode = 'check_violation';
  end if;

  select * into v_old from public.association a where a.id = p_association_id for update;

  insert into public.stored_file (id, association_id, storage_key, content_type, size_bytes, sha256, stored_at, file_name)
  values (
    p_file_id, p_association_id, p_file_storage_key, p_file_content_type, p_file_size_bytes, p_file_sha256, p_now,
    p_file_name
  );

  insert into public.manager_invitation (association_id, email, token_hash, invited_at, expires_at)
  values (p_association_id, v_email, p_token_hash, p_now, p_expires_at)
  returning id into v_invitation_id;

  insert into public.management_firm_change (
    id, association_id, changed_at, authorising_director, instruction_file_id, outgoing_firm_name,
    incoming_firm_name, incoming_invitation_id, recorded_by_staff_id
  )
  values (
    v_change_id, p_association_id, p_now, v_director, p_file_id, v_old.firm_name, btrim(p_firm_name),
    v_invitation_id, p_staff_id
  );

  select coalesce(jsonb_agg(jsonb_build_object('personId', u.id, 'name', u.name, 'email', u.email) order by u.name), '[]'::jsonb)
  into v_removed
  from public.current_manager_role r
  join people."user" u on u.id = r.person_id
  where r.association_id = p_association_id;

  insert into public.manager_removal (manager_role_id, association_id, removed_at, reason, firm_change_id)
  select r.id, r.association_id, p_now,
    format('The Management Firm changed, on %s''s written instruction.', v_director), v_change_id
  from public.current_manager_role r
  where r.association_id = p_association_id;

  update public.association
  set firm_name = btrim(p_firm_name),
    firm_address = nullif(btrim(p_firm_address), ''),
    firm_phone = nullif(btrim(p_firm_phone), ''),
    firm_email = nullif(lower(btrim(p_firm_email)), '')
  where id = p_association_id;

  insert into public.email_message (association_id, created_at, kind, recipients, subject, body, withheld)
  values (
    p_association_id, p_now, 'manager_invitation', array[v_email], p_subject, p_body,
    case when p_withheld then 'demonstration' end
  )
  returning id into v_message_id;

  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values (
    p_association_id, p_now, 'staff', p_staff_id, v_staff_name, 'association.change_firm',
    jsonb_build_object(
      'firmChangeId', v_change_id,
      'authorisingDirector', v_director,
      'instructionFileId', p_file_id,
      'instructionFileName', p_file_name,
      'from', jsonb_build_object(
        'name', v_old.firm_name, 'address', v_old.firm_address, 'phone', v_old.firm_phone, 'email', v_old.firm_email
      ),
      'to', jsonb_build_object(
        'name', btrim(p_firm_name), 'address', nullif(btrim(p_firm_address), ''),
        'phone', nullif(btrim(p_firm_phone), ''), 'email', nullif(lower(btrim(p_firm_email)), '')
      ),
      'removedManagers', v_removed,
      'email', v_email,
      'invitationId', v_invitation_id,
      'expiresAt', staff_console.iso_instant(p_expires_at)
    )
  );

  return query select v_invitation_id, case when p_withheld then null else v_message_id end;
end
$$;

-- Resets a Manager's lost second factor (D-126), after staff have phoned the
-- Management Firm's contact on file: their authenticator and backup codes are
-- removed and every session ends, so they enrol again at their next sign-in.
-- Each Association they manage gets the Mercurius activity entry. Returns how
-- many. Staff are never Managers, so nobody resets their own.
create function staff_console.reset_manager_second_factor(
  p_staff_id uuid,
  p_now timestamptz,
  p_person_id uuid,
  p_phone_check text
) returns integer
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text := staff_console.acting_staff_name(p_staff_id);
  v_check text := btrim(p_phone_check);
  v_person people."user";
  v_count integer;
begin
  if v_check is null or v_check = '' then
    raise exception 'Record the phone check with the Management Firm' using errcode = 'check_violation';
  end if;
  select * into v_person from people."user" u where u.id = p_person_id;
  if v_person.id is null
    or not exists (select 1 from public.current_manager_role r where r.person_id = p_person_id)
  then
    raise exception 'There is no such Manager' using errcode = 'no_data_found';
  end if;
  if v_person.sign_in_disabled then
    raise exception '% is a fictional demo person, who can''t sign in', v_person.name using errcode = 'check_violation';
  end if;

  delete from people.two_factor where user_id = p_person_id;
  delete from people.session where user_id = p_person_id;
  update people."user" set two_factor_enabled = false, updated_at = p_now where id = p_person_id;

  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  select r.association_id, p_now, 'staff', p_staff_id, v_staff_name, 'manager.reset_second_factor',
    jsonb_build_object('personId', v_person.id, 'name', v_person.name, 'email', v_person.email, 'phoneCheck', v_check)
  from public.current_manager_role r
  where r.person_id = p_person_id;
  get diagnostics v_count = row_count;
  return v_count;
end
$$;

revoke all on function staff_console.change_management_firm(
  uuid, timestamptz, uuid, text, uuid, text, text, bigint, text, text, text, text, text, text, text, text,
  timestamptz, text, text, boolean
) from public;
revoke all on function staff_console.reset_manager_second_factor(uuid, timestamptz, uuid, text) from public;

grant execute on function staff_console.change_management_firm(
  uuid, timestamptz, uuid, text, uuid, text, text, bigint, text, text, text, text, text, text, text, text,
  timestamptz, text, text, boolean
) to hoa_staff;
grant execute on function staff_console.reset_manager_second_factor(uuid, timestamptz, uuid, text) to hoa_staff;

------------------------------------------------------------------------------
-- Belt and braces, as before
------------------------------------------------------------------------------

revoke all on public.manager_removal, public.management_firm_change, public.current_manager_role
  from hoa_staff, hoa_staff_auth, anon, authenticated, service_role;
revoke all on staff_console.management_firm_change from anon, authenticated, service_role, public;
revoke delete, truncate on all tables in schema public from hoa_app;
