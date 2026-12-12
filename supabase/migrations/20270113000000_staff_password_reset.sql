-- Staff reset a forgotten password by e-mail (D-246).
--
-- * The Staff login instance e-mails a one-time link to a Mercurius address with
--   a staff login that can sign in. The app keeps its copy, without the link, in
--   email_message like any other message (D-128). It belongs to no Association.
-- * The Staff Console's role writes that copy only through the function below,
--   which refuses an address with no staff login, or one that can't sign in.
-- * Nothing here is Mercurius activity: a reset changes no Association's records,
--   so no audit entry is written. Each request and reset is kept in staff.attempt,
--   as staff sign-ins are.

-- Keeps the copy of a staff password-reset e-mail. Returns its id, or null when
-- the address has no staff login that can sign in, which is then sent nothing.
create function staff_console.record_staff_password_reset(
  p_now timestamptz,
  p_email text,
  p_subject text,
  p_body text
) returns uuid
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_email text := lower(btrim(p_email));
  v_message_id uuid;
begin
  if not exists (select 1 from staff."user" u where u.email = v_email and not u.sign_in_disabled) then
    return null;
  end if;

  insert into public.email_message (association_id, created_at, kind, recipients, subject, body, withheld)
  values (null, p_now, 'staff_password_reset', array[v_email], p_subject, p_body, null)
  returning id into v_message_id;

  return v_message_id;
end
$$;

-- Staff-sent messages are now Manager invitations, Referral introductions and
-- staff password resets.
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
  where m.id = p_message_id and m.kind in ('manager_invitation', 'referral_introduction', 'staff_password_reset')
$$;

revoke all on function staff_console.record_staff_password_reset(timestamptz, text, text, text) from public;
grant execute on function staff_console.record_staff_password_reset(timestamptz, text, text, text) to hoa_staff;
