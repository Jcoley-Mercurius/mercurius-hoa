-- Mercurius Staff send a new link for a Manager invitation (D-238).
--
-- * While an Association has no Manager who can sign in (D-175), staff may send
--   a new link for the newest Manager invitation to an address from the Staff
--   Console. That covers setup (D-064) and a change of Management Firm (D-067).
-- * It is a new invitation to the same address, so the old link stops working,
--   as with a resend from the Workspace (D-068), and it is logged as Mercurius
--   activity in the same words.
-- * An invitation withdrawn by a change of Management Firm (D-177) is never
--   resent. Once a Manager can sign in, resending is theirs from the Workspace.

------------------------------------------------------------------------------
-- The Staff Console's view of Managers says who can sign in
------------------------------------------------------------------------------

-- As before, with whether each Manager can sign in: a demo's fictional Manager
-- (D-150) can't, so doesn't count as one who can.
create or replace view staff_console.association_manager as
select r.association_id, r.person_id, u.name, u.email, r.granted_at, u.two_factor_enabled,
  not u.sign_in_disabled as can_sign_in
from public.manager_role r
join people."user" u on u.id = r.person_id
where not exists (select 1 from public.manager_removal m where m.manager_role_id = r.id);

------------------------------------------------------------------------------
-- Sending a new link
------------------------------------------------------------------------------

-- Sends a new link for a Manager invitation: a new invitation to the same
-- address, with its e-mail and its Mercurius activity entry naming the one it
-- replaces, in one transaction. Refused unless the invitation is the newest to
-- its address on the Association, neither accepted nor withdrawn by a change of
-- Management Firm, and the Association has no Manager who can sign in. Returns
-- the new invitation and the message to deliver, or a null message when it is
-- withheld (D-151).
create function staff_console.resend_manager_invitation(
  p_staff_id uuid,
  p_now timestamptz,
  p_association_id uuid,
  p_invitation_id uuid,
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
  v_previous public.manager_invitation;
  v_invitation_id uuid;
  v_message_id uuid;
begin
  perform staff_console.refuse_if_left(p_association_id);
  -- One change to the team at a time: an acceptance, or another resend, waits.
  perform public.lock_manager_team(p_association_id);

  select * into v_previous
  from public.manager_invitation i
  where i.id = p_invitation_id and i.association_id = p_association_id;
  if not found then
    raise exception 'There is no such invitation' using errcode = 'no_data_found';
  end if;

  if exists (select 1 from public.manager_role r where r.invitation_id = v_previous.id) then
    raise exception 'The invitation has been accepted' using errcode = 'check_violation';
  end if;
  if public.manager_invitation_withdrawn(v_previous.id) then
    raise exception 'A change of Management Firm withdrew the invitation, so it is never resent'
      using errcode = 'check_violation';
  end if;
  if exists (
    select 1 from public.manager_invitation later
    where later.association_id = v_previous.association_id
      and later.email = v_previous.email
      and later.sequence > v_previous.sequence
  ) then
    raise exception 'A newer invitation has been sent to %', v_previous.email using errcode = 'check_violation';
  end if;
  if exists (
    select 1 from public.current_manager_role r join people."user" u on u.id = r.person_id
    where r.association_id = p_association_id and not u.sign_in_disabled
  ) then
    raise exception 'The Association has a Manager who can sign in, so resending is theirs from the Workspace'
      using errcode = 'check_violation';
  end if;
  if exists (select 1 from people."user" u where u.email = v_previous.email and u.sign_in_disabled) then
    raise exception '% belongs to a fictional demo person', v_previous.email using errcode = 'check_violation';
  end if;

  insert into public.manager_invitation (association_id, email, token_hash, invited_at, expires_at)
  values (p_association_id, v_previous.email, p_token_hash, p_now, p_expires_at)
  returning id into v_invitation_id;

  insert into public.email_message (association_id, created_at, kind, recipients, subject, body, withheld)
  values (
    p_association_id, p_now, 'manager_invitation', array[v_previous.email], p_subject, p_body,
    case when p_withheld then 'demonstration' end
  )
  returning id into v_message_id;

  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values (
    p_association_id, p_now, 'staff', p_staff_id, v_staff_name, 'manager.resend_invitation',
    jsonb_build_object(
      'email', v_previous.email, 'invitationId', v_invitation_id, 'replaces', v_previous.id,
      'expiresAt', staff_console.iso_instant(p_expires_at)
    )
  );

  return query select v_invitation_id, case when p_withheld then null else v_message_id end;
end
$$;

revoke all on function staff_console.resend_manager_invitation(uuid, timestamptz, uuid, uuid, text, timestamptz, text, text, boolean) from public;
grant execute on function staff_console.resend_manager_invitation(uuid, timestamptz, uuid, uuid, text, timestamptz, text, text, boolean) to hoa_staff;
