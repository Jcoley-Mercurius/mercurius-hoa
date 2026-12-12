-- Mercurius Staff invite and remove one another from the Staff Console (D-247).
--
-- * Any staff member may invite a colleague at a Mercurius address. The
--   invitation is insert-only and keyed by the hash of its link's token, as a
--   Manager invitation is. Its e-mail's copy is kept without the link (D-128) and
--   belongs to no Association. A new link replaces the old one; a withdrawn
--   invitation opens nothing.
-- * Accepting makes the staff login through staff.create_login, as the
--   operator's script does, and the new staff member sets up an authenticator at
--   their first sign-in. An address whose login was removed gets the same login
--   back, with a new password and no authenticator.
-- * Removing a colleague disables their sign-in and ends their sessions, but
--   keeps the login, so their name stays on everything they did (D-111). Nobody
--   removes themselves, the last staff member who can sign in, or a fictional
--   staff actor (D-152).
-- * Each step writes one audit entry that belongs to no Association, as the
--   second-factor reset does, so none of it is Mercurius activity.
-- * The app holds the list of Mercurius domains and checks each address against
--   it (D-126); these functions keep the rest of the rules.

------------------------------------------------------------------------------
-- Invitations
------------------------------------------------------------------------------

-- Insert-only. Written only by the Staff Console's functions below.
create table staff.invitation (
  id uuid primary key default gen_random_uuid(),
  -- Orders invitations to one address: a later one replaces every earlier one.
  sequence bigint generated always as identity unique,
  email text not null check (email = lower(email) and email like '%_@_%'),
  name text not null check (btrim(name) <> ''),
  token_hash text not null unique,
  invited_at timestamptz not null,
  expires_at timestamptz not null check (expires_at > invited_at),
  invited_by uuid not null references staff."user" (id),
  invited_by_name text not null check (btrim(invited_by_name) <> '')
);

create index staff_invitation_by_email on staff.invitation (email, sequence desc);

create table staff.invitation_withdrawal (
  invitation_id uuid primary key references staff.invitation (id),
  withdrawn_at timestamptz not null,
  withdrawn_by uuid not null references staff."user" (id),
  withdrawn_by_name text not null check (btrim(withdrawn_by_name) <> '')
);

create table staff.invitation_acceptance (
  invitation_id uuid primary key references staff.invitation (id),
  accepted_at timestamptz not null,
  staff_id uuid not null references staff."user" (id)
);

------------------------------------------------------------------------------
-- Removals, and logins given back
------------------------------------------------------------------------------

-- Insert-only. A staff member's latest change says whether they are removed now.
-- sign_in_disabled on the login follows it, so the login instance's session hook
-- refuses a removed staff member as it refuses a fictional actor.
create table staff.membership_change (
  id uuid primary key default gen_random_uuid(),
  sequence bigint generated always as identity unique,
  staff_id uuid not null references staff."user" (id),
  change text not null check (change in ('removed', 'restored')),
  occurred_at timestamptz not null,
  -- Who removed them, or, for a login given back, the staff member themselves.
  actor_id uuid not null references staff."user" (id),
  actor_name text not null check (btrim(actor_name) <> ''),
  -- The invitation whose acceptance gave the login back.
  invitation_id uuid references staff.invitation (id),
  check ((change = 'restored') = (invitation_id is not null))
);

create index staff_membership_change_by_staff on staff.membership_change (staff_id, sequence desc);

revoke all on staff.invitation, staff.invitation_withdrawal, staff.invitation_acceptance,
  staff.membership_change from anon, authenticated, service_role, public;

-- Whether a staff member is removed now: their latest change is a removal.
create function staff.is_removed(p_staff_id uuid) returns boolean
  language sql stable
  security definer
  set search_path = ''
as $$
  select coalesce((
    select c.change = 'removed'
    from staff.membership_change c
    where c.staff_id = p_staff_id
    order by c.sequence desc
    limit 1
  ), false)
$$;

revoke all on function staff.is_removed(uuid) from public;

-- One change to who is on staff at a time: a removal, an acceptance or an
-- invitation waits for any other, so two staff can't remove each other at once.
create function staff.lock_membership() returns void
  language sql
  security definer
  set search_path = ''
as $$
  select pg_advisory_xact_lock(hashtext('mercurius-hoa staff membership'))
$$;

revoke all on function staff.lock_membership() from public;

------------------------------------------------------------------------------
-- A removed staff member acts nowhere in the Staff Console
------------------------------------------------------------------------------

-- As before, and a removed staff member is refused too: their sessions ended,
-- but a request already under way can't act for them. A fictional actor such as
-- Morgan Reyes still acts for the demo seed (D-152).
create or replace function staff_console.acting_staff_name(p_staff_id uuid) returns text
  language plpgsql stable
  security definer
  set search_path = ''
as $$
declare
  v_name text;
begin
  select u.name into v_name from staff."user" u where u.id = p_staff_id;
  if v_name is null or staff.is_removed(p_staff_id) then
    raise exception 'Only Mercurius Staff act in the Staff Console' using errcode = 'insufficient_privilege';
  end if;
  return v_name;
end
$$;

------------------------------------------------------------------------------
-- The Staff Console's views
------------------------------------------------------------------------------

-- As before, with when each staff member was removed and by whom, if they are
-- removed now, and whether they are a fictional staff actor (D-152).
create or replace view staff_console.staff_member as
select
  u.id, u.name, u.email, u.two_factor_enabled, u.sign_in_disabled, u.created_at,
  case when latest.change = 'removed' then latest.occurred_at end as removed_at,
  case when latest.change = 'removed' then latest.actor_name end as removed_by_name,
  u.sign_in_disabled and latest.change is null as fictional
from staff."user" u
left join lateral (
  select c.change, c.occurred_at, c.actor_name
  from staff.membership_change c
  where c.staff_id = u.id
  order by c.sequence desc
  limit 1
) latest on true;

-- Staff invitations, with whether each was accepted, withdrawn or replaced by a
-- newer one to the same address. Never the token's hash.
create view staff_console.staff_invitation as
select
  i.id, i.email, i.name, i.invited_at, i.expires_at, i.invited_by_name,
  exists (select 1 from staff.invitation_acceptance a where a.invitation_id = i.id) as accepted,
  exists (select 1 from staff.invitation_withdrawal w where w.invitation_id = i.id) as withdrawn,
  exists (select 1 from staff.invitation later where later.email = i.email and later.sequence > i.sequence) as replaced,
  -- Whether the address belongs to a removed login, which accepting gives back.
  -- Spelt out rather than calling staff.is_removed, which only definers may call.
  exists (
    select 1 from staff."user" u
    where u.email = i.email
      and (
        select c.change from staff.membership_change c
        where c.staff_id = u.id
        order by c.sequence desc
        limit 1
      ) = 'removed'
  ) as restores
from staff.invitation i;

grant select on staff_console.staff_invitation to hoa_staff;

------------------------------------------------------------------------------
-- Inviting, sending a new link and withdrawing
------------------------------------------------------------------------------

-- Refuses an address that has a staff login, unless that login was removed.
create function staff_console.refuse_staff_login_address(p_email text) returns void
  language plpgsql stable
  security definer
  set search_path = ''
as $$
declare
  v_login staff."user";
begin
  select * into v_login from staff."user" u where u.email = p_email;
  if v_login.id is null or staff.is_removed(v_login.id) then
    return;
  end if;
  if v_login.sign_in_disabled then
    raise exception '% belongs to a fictional staff actor', p_email using errcode = 'check_violation';
  end if;
  raise exception '% already has a staff login', p_email using errcode = 'unique_violation';
end
$$;

revoke all on function staff_console.refuse_staff_login_address(text) from public;

-- The invitation e-mail's copy, which belongs to no Association.
create function staff_console.keep_staff_invitation_email(p_now timestamptz, p_email text, p_subject text, p_body text)
  returns uuid
  language sql
  security definer
  set search_path = ''
as $$
  insert into public.email_message (association_id, created_at, kind, recipients, subject, body, withheld)
  values (null, p_now, 'staff_invitation', array[p_email], p_subject, p_body, null)
  returning id
$$;

revoke all on function staff_console.keep_staff_invitation_email(timestamptz, text, text, text) from public;

-- Invites a colleague: an insert-only invitation keyed by the hash of its link's
-- token, the copy of its e-mail without the link, and one audit entry that
-- belongs to no Association. Returns the invitation and the message to deliver.
create function staff_console.invite_staff_member(
  p_staff_id uuid,
  p_now timestamptz,
  p_name text,
  p_email text,
  p_token_hash text,
  p_expires_at timestamptz,
  p_subject text,
  p_body text
) returns table (invitation_id uuid, message_id uuid)
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text;
  v_email text := lower(btrim(p_email));
  v_invitation_id uuid;
  v_message_id uuid;
begin
  perform staff.lock_membership();
  v_staff_name := staff_console.acting_staff_name(p_staff_id);
  perform staff_console.refuse_staff_login_address(v_email);

  insert into staff.invitation (email, name, token_hash, invited_at, expires_at, invited_by, invited_by_name)
  values (v_email, btrim(p_name), p_token_hash, p_now, p_expires_at, p_staff_id, v_staff_name)
  returning id into v_invitation_id;

  v_message_id := staff_console.keep_staff_invitation_email(p_now, v_email, p_subject, p_body);

  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values (
    null, p_now, 'staff', p_staff_id, v_staff_name, 'staff.invite',
    jsonb_build_object(
      'email', v_email, 'name', btrim(p_name), 'invitationId', v_invitation_id,
      'expiresAt', staff_console.iso_instant(p_expires_at)
    )
  );

  return query select v_invitation_id, v_message_id;
end
$$;

-- The newest invitation to its address, neither accepted nor withdrawn: the one
-- a new link replaces or a withdrawal stops. Refuses any other.
create function staff_console.pending_staff_invitation(p_invitation_id uuid) returns staff.invitation
  language plpgsql stable
  security definer
  set search_path = ''
as $$
declare
  v_invitation staff.invitation;
begin
  select * into v_invitation from staff.invitation i where i.id = p_invitation_id;
  if v_invitation.id is null then
    raise exception 'There is no such invitation' using errcode = 'no_data_found';
  end if;
  if exists (select 1 from staff.invitation_acceptance a where a.invitation_id = v_invitation.id) then
    raise exception 'The invitation has been accepted' using errcode = 'check_violation';
  end if;
  if exists (select 1 from staff.invitation_withdrawal w where w.invitation_id = v_invitation.id) then
    raise exception 'The invitation has been withdrawn' using errcode = 'check_violation';
  end if;
  if exists (
    select 1 from staff.invitation later
    where later.email = v_invitation.email and later.sequence > v_invitation.sequence
  ) then
    raise exception 'A newer invitation has been sent to %', v_invitation.email using errcode = 'check_violation';
  end if;
  return v_invitation;
end
$$;

revoke all on function staff_console.pending_staff_invitation(uuid) from public;

-- Sends a new link: a new invitation to the same address and name, so the old
-- link stops working, with its e-mail and one audit entry naming the one it
-- replaces. Refused once the address has a staff login that isn't removed.
create function staff_console.resend_staff_invitation(
  p_staff_id uuid,
  p_now timestamptz,
  p_invitation_id uuid,
  p_token_hash text,
  p_expires_at timestamptz,
  p_subject text,
  p_body text
) returns table (invitation_id uuid, message_id uuid)
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text;
  v_previous staff.invitation;
  v_invitation_id uuid;
  v_message_id uuid;
begin
  perform staff.lock_membership();
  v_staff_name := staff_console.acting_staff_name(p_staff_id);
  v_previous := staff_console.pending_staff_invitation(p_invitation_id);
  perform staff_console.refuse_staff_login_address(v_previous.email);

  insert into staff.invitation (email, name, token_hash, invited_at, expires_at, invited_by, invited_by_name)
  values (v_previous.email, v_previous.name, p_token_hash, p_now, p_expires_at, p_staff_id, v_staff_name)
  returning id into v_invitation_id;

  v_message_id := staff_console.keep_staff_invitation_email(p_now, v_previous.email, p_subject, p_body);

  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values (
    null, p_now, 'staff', p_staff_id, v_staff_name, 'staff.resend_invitation',
    jsonb_build_object(
      'email', v_previous.email, 'invitationId', v_invitation_id, 'replaces', v_previous.id,
      'expiresAt', staff_console.iso_instant(p_expires_at)
    )
  );

  return query select v_invitation_id, v_message_id;
end
$$;

-- Withdraws an invitation, so its link opens nothing. One audit entry.
create function staff_console.withdraw_staff_invitation(p_staff_id uuid, p_now timestamptz, p_invitation_id uuid)
  returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text;
  v_invitation staff.invitation;
begin
  perform staff.lock_membership();
  v_staff_name := staff_console.acting_staff_name(p_staff_id);
  v_invitation := staff_console.pending_staff_invitation(p_invitation_id);

  insert into staff.invitation_withdrawal (invitation_id, withdrawn_at, withdrawn_by, withdrawn_by_name)
  values (v_invitation.id, p_now, p_staff_id, v_staff_name);

  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values (
    null, p_now, 'staff', p_staff_id, v_staff_name, 'staff.withdraw_invitation',
    jsonb_build_object('email', v_invitation.email, 'invitationId', v_invitation.id)
  );
end
$$;

------------------------------------------------------------------------------
-- Accepting
------------------------------------------------------------------------------

-- What the invitation's link opens, found by the hash of its token; nothing for
-- a token that matches no invitation.
create function staff_console.staff_invitation_for_token(p_token_hash text)
  returns table (
    id uuid,
    email text,
    name text,
    expires_at timestamptz,
    accepted boolean,
    withdrawn boolean,
    replaced boolean,
    restores boolean
  )
  language sql stable
  security definer
  set search_path = ''
as $$
  select v.id, v.email, v.name, v.expires_at, v.accepted, v.withdrawn, v.replaced, v.restores
  from staff_console.staff_invitation v
  join staff.invitation i on i.id = v.id
  where i.token_hash = p_token_hash
$$;

-- Accepts an invitation from its link. A new address gets a login made by
-- staff.create_login, as the operator's script makes one. An address whose login
-- was removed gets that login back: a new password, its authenticator and any
-- sessions gone, and its name kept. Either way the staff member sets up an
-- authenticator at their first sign-in. One audit entry, by the staff member.
-- Returns the login's id.
create function staff_console.accept_staff_invitation(
  p_now timestamptz,
  p_token_hash text,
  p_new_id uuid,
  p_password_hash text
) returns uuid
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_invitation staff.invitation;
  v_login staff."user";
  v_restored boolean := false;
begin
  perform staff.lock_membership();

  select * into v_invitation from staff.invitation i where i.token_hash = p_token_hash;
  if v_invitation.id is null then
    raise exception 'There is no such invitation' using errcode = 'no_data_found';
  end if;
  perform staff_console.pending_staff_invitation(v_invitation.id);
  if v_invitation.expires_at <= p_now then
    raise exception 'The invitation has expired' using errcode = 'check_violation';
  end if;
  perform staff_console.refuse_staff_login_address(v_invitation.email);

  select * into v_login from staff."user" u where u.email = v_invitation.email;
  if v_login.id is null then
    perform staff.create_login(p_new_id, v_invitation.name, v_invitation.email, p_password_hash, p_now);
    select * into v_login from staff."user" u where u.id = p_new_id;
  else
    v_restored := true;
    delete from staff.two_factor where user_id = v_login.id;
    delete from staff.session where user_id = v_login.id;
    update staff.account set password = p_password_hash, updated_at = p_now
    where user_id = v_login.id and provider_id = 'credential';
    if not found then
      insert into staff.account (account_id, provider_id, user_id, password, created_at, updated_at)
      values (v_login.id::text, 'credential', v_login.id, p_password_hash, p_now, p_now);
    end if;
    update staff."user" set sign_in_disabled = false, two_factor_enabled = false, updated_at = p_now
    where id = v_login.id;
    insert into staff.membership_change (staff_id, change, occurred_at, actor_id, actor_name, invitation_id)
    values (v_login.id, 'restored', p_now, v_login.id, v_login.name, v_invitation.id);
  end if;

  insert into staff.invitation_acceptance (invitation_id, accepted_at, staff_id)
  values (v_invitation.id, p_now, v_login.id);

  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values (
    null, p_now, 'staff', v_login.id, v_login.name, 'staff.accept_invitation',
    jsonb_build_object('email', v_invitation.email, 'invitationId', v_invitation.id, 'restored', v_restored)
  );

  return v_login.id;
end
$$;

------------------------------------------------------------------------------
-- Removing
------------------------------------------------------------------------------

-- Removes a colleague: their sign-in is disabled and every session ends, but the
-- login stays, so their name stays on what they did (D-111). Refused for oneself,
-- for a fictional staff actor, for someone already removed, and for the last
-- staff member who can sign in. One audit entry.
create function staff_console.remove_staff_member(p_staff_id uuid, p_now timestamptz, p_member_id uuid)
  returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text;
  v_member staff."user";
begin
  perform staff.lock_membership();
  -- After the lock, so a colleague who has just removed the actor is seen.
  v_staff_name := staff_console.acting_staff_name(p_staff_id);

  if p_member_id = p_staff_id then
    raise exception 'Nobody removes themselves' using errcode = 'insufficient_privilege';
  end if;
  select * into v_member from staff."user" u where u.id = p_member_id;
  if v_member.id is null then
    raise exception 'There is no such staff member' using errcode = 'no_data_found';
  end if;
  if staff.is_removed(v_member.id) then
    raise exception '% has already been removed', v_member.name using errcode = 'check_violation';
  end if;
  if v_member.sign_in_disabled then
    raise exception '% is a fictional staff actor, who can''t sign in', v_member.name using errcode = 'check_violation';
  end if;
  if not exists (select 1 from staff."user" u where u.id <> v_member.id and not u.sign_in_disabled) then
    raise exception '% is the last staff member who can sign in', v_member.name using errcode = 'check_violation';
  end if;

  update staff."user" set sign_in_disabled = true, updated_at = p_now where id = v_member.id;
  delete from staff.session where user_id = v_member.id;
  insert into staff.membership_change (staff_id, change, occurred_at, actor_id, actor_name)
  values (v_member.id, 'removed', p_now, p_staff_id, v_staff_name);

  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values (
    null, p_now, 'staff', p_staff_id, v_staff_name, 'staff.remove',
    jsonb_build_object('staffMemberId', v_member.id, 'name', v_member.name, 'email', v_member.email)
  );
end
$$;

------------------------------------------------------------------------------
-- E-mail delivery, and grants
------------------------------------------------------------------------------

-- Staff-sent messages now include staff invitations.
create or replace function staff_console.record_email_delivery(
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
  where m.id = p_message_id
    and m.kind in ('manager_invitation', 'referral_introduction', 'staff_password_reset', 'staff_invitation')
$$;

revoke all on function staff_console.invite_staff_member(uuid, timestamptz, text, text, text, timestamptz, text, text) from public;
revoke all on function staff_console.resend_staff_invitation(uuid, timestamptz, uuid, text, timestamptz, text, text) from public;
revoke all on function staff_console.withdraw_staff_invitation(uuid, timestamptz, uuid) from public;
revoke all on function staff_console.staff_invitation_for_token(text) from public;
revoke all on function staff_console.accept_staff_invitation(timestamptz, text, uuid, text) from public;
revoke all on function staff_console.remove_staff_member(uuid, timestamptz, uuid) from public;

grant execute on function staff_console.invite_staff_member(uuid, timestamptz, text, text, text, timestamptz, text, text) to hoa_staff;
grant execute on function staff_console.resend_staff_invitation(uuid, timestamptz, uuid, text, timestamptz, text, text) to hoa_staff;
grant execute on function staff_console.withdraw_staff_invitation(uuid, timestamptz, uuid) to hoa_staff;
grant execute on function staff_console.staff_invitation_for_token(text) to hoa_staff;
grant execute on function staff_console.accept_staff_invitation(timestamptz, text, uuid, text) to hoa_staff;
grant execute on function staff_console.remove_staff_member(uuid, timestamptz, uuid) to hoa_staff;
