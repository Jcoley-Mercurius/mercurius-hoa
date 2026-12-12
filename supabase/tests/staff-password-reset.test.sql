-- A staff member resets a forgotten password by e-mail (D-246). The Staff
-- Console's role keeps the copy of the e-mail only for a staff login that can
-- sign in, and writes no Mercurius activity for it.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(10);

insert into staff."user" (id, name, email, two_factor_enabled) values
  ('00000000-0000-4000-8000-0000000006e1', 'Sam Staff', 'sam@pgtap-reset.mercurius.test', true);
select staff.create_fictional_member('00000000-0000-4000-8000-0000000006e2', 'Morgan Fictional', 'morgan-reset@example.com', now());

grant usage on schema extensions to hoa_staff, hoa_staff_auth, hoa_app;

set local role hoa_staff;

select isnt(
  staff_console.record_staff_password_reset('2031-01-01T09:00:00Z', ' Sam@PGTAP-Reset.Mercurius.test ', 'Reset', 'Body'),
  null,
  'the copy is kept for a staff login that can sign in, whatever the case of its address'
);
select is(
  staff_console.record_staff_password_reset('2031-01-01T09:00:00Z', 'morgan-reset@example.com', 'Reset', 'Body'),
  null,
  'nothing is kept for a fictional staff actor, who is sent nothing'
);
select is(
  staff_console.record_staff_password_reset('2031-01-01T09:00:00Z', 'nobody@pgtap-reset.mercurius.test', 'Reset', 'Body'),
  null,
  'nothing is kept for an address with no staff login'
);
select lives_ok(
  $$ select staff_console.record_email_delivery(
       (select staff_console.record_staff_password_reset('2031-01-01T09:00:00Z', 'sam@pgtap-reset.mercurius.test', 'Reset', 'Body')),
       '2031-01-01T09:00:01Z', 'sent', 'memory') $$,
  'the Staff Console records the hand-over of a staff reset e-mail'
);

reset role;

select results_eq(
  $$ select association_id, kind, recipients from public.email_message
     where created_at = '2031-01-01T09:00:00Z' and kind = 'staff_password_reset' $$,
  $$ values (null::uuid, 'staff_password_reset', array['sam@pgtap-reset.mercurius.test']),
            (null::uuid, 'staff_password_reset', array['sam@pgtap-reset.mercurius.test']) $$,
  'each copy belongs to no Association and names only the staff member'
);
select results_eq(
  $$ select d.outcome from public.email_delivery d
     join public.email_message m on m.id = d.message_id
     where m.kind = 'staff_password_reset' and m.created_at = '2031-01-01T09:00:00Z' $$,
  $$ values ('sent') $$,
  'the hand-over is recorded'
);
select is(
  (select count(*)::int from public.audit_log where occurred_at = '2031-01-01T09:00:00Z'),
  0,
  'a staff password reset is not Mercurius activity'
);
select is(
  (select count(*)::int from public.email_message where recipients = array['morgan-reset@example.com']),
  0,
  'the fictional actor has no copy'
);

set local role hoa_app;
select throws_ok(
  $$ select staff_console.record_staff_password_reset(now(), 'sam@pgtap-reset.mercurius.test', 'Reset', 'Body') $$,
  '42501', null,
  'the Workspace role cannot keep a staff reset e-mail'
);
reset role;

set local role hoa_staff_auth;
select throws_ok(
  $$ select staff_console.record_staff_password_reset(now(), 'sam@pgtap-reset.mercurius.test', 'Reset', 'Body') $$,
  '42501', null,
  'the staff login role cannot either'
);
reset role;

select * from finish();
rollback;
