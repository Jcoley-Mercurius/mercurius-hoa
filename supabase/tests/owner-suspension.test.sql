-- Database boundaries for suspending a login, resetting an owner's second
-- factor and changing a login e-mail (D-060, D-062, D-126): each stays with its
-- Association; a suspension needs its reasons and only its lifting can change;
-- the factor reset never touches a Manager's login; a login e-mail changes only
-- through a confirmed request; and nothing can be deleted.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(19);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000002a0', now(), 'pgtap-suspend-a', false, 'Alpha HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000002b0', now(), 'pgtap-suspend-b', false, 'Beta HOA', 'Lee', 'America/New_York');
insert into public.roster_owner (id, association_id, created_at, name, mailing_address) values
  ('00000000-0000-4000-8000-0000000002a1', '00000000-0000-4000-8000-0000000002a0', now(), 'Ada Owner', '1 Alpha Way'),
  ('00000000-0000-4000-8000-0000000002a2', '00000000-0000-4000-8000-0000000002a0', now(), 'Mo Manager', '2 Alpha Way'),
  ('00000000-0000-4000-8000-0000000002b1', '00000000-0000-4000-8000-0000000002b0', now(), 'Ada Owner', '1 Beta Way');
insert into people."user" (id, name, email, two_factor_enabled) values
  ('00000000-0000-4000-8000-0000000002c1', 'Ada Owner', 'ada@suspend.pgtap', true),
  ('00000000-0000-4000-8000-0000000002c2', 'Mo Manager', 'mo@suspend.pgtap', true),
  ('00000000-0000-4000-8000-0000000002c3', 'Nobody Here', 'nobody@suspend.pgtap', false);
insert into people.two_factor (user_id, secret, backup_codes) values
  ('00000000-0000-4000-8000-0000000002c1', 'encrypted', 'encrypted'),
  ('00000000-0000-4000-8000-0000000002c2', 'encrypted', 'encrypted');
insert into public.owner_invitation (id, association_id, roster_owner_id, email, token_hash, invited_at, expires_at) values
  ('00000000-0000-4000-8000-0000000002a4', '00000000-0000-4000-8000-0000000002a0',
   '00000000-0000-4000-8000-0000000002a1', 'ada@suspend.pgtap', 'suspend-hash-a', now(), now() + interval '7 days'),
  ('00000000-0000-4000-8000-0000000002a5', '00000000-0000-4000-8000-0000000002a0',
   '00000000-0000-4000-8000-0000000002a2', 'mo@suspend.pgtap', 'suspend-hash-m', now(), now() + interval '7 days'),
  ('00000000-0000-4000-8000-0000000002b4', '00000000-0000-4000-8000-0000000002b0',
   '00000000-0000-4000-8000-0000000002b1', 'ada@suspend.pgtap', 'suspend-hash-b', now(), now() + interval '7 days');
insert into public.owner_access (association_id, person_id, roster_owner_id, granted_at, invitation_id, ownership_statement) values
  ('00000000-0000-4000-8000-0000000002a0', '00000000-0000-4000-8000-0000000002c1',
   '00000000-0000-4000-8000-0000000002a1', now(), '00000000-0000-4000-8000-0000000002a4', 'I own Parcel 1.'),
  ('00000000-0000-4000-8000-0000000002a0', '00000000-0000-4000-8000-0000000002c2',
   '00000000-0000-4000-8000-0000000002a2', now(), '00000000-0000-4000-8000-0000000002a5', 'I own Parcel 2.'),
  ('00000000-0000-4000-8000-0000000002b0', '00000000-0000-4000-8000-0000000002c1',
   '00000000-0000-4000-8000-0000000002b1', now(), '00000000-0000-4000-8000-0000000002b4', 'I own Parcel 1.');
insert into public.manager_role (association_id, person_id, granted_at) values
  ('00000000-0000-4000-8000-0000000002b0', '00000000-0000-4000-8000-0000000002c2', now());
insert into public.login_email_change (id, association_id, person_id, new_email, token_hash, requested_at, expires_at) values
  ('00000000-0000-4000-8000-0000000002a6', '00000000-0000-4000-8000-0000000002a0',
   '00000000-0000-4000-8000-0000000002c1', 'ada.new@suspend.pgtap', 'change-hash-a', now(), now() + interval '1 day'),
  ('00000000-0000-4000-8000-0000000002b6', '00000000-0000-4000-8000-0000000002b0',
   '00000000-0000-4000-8000-0000000002c1', 'ada.beta@suspend.pgtap', 'change-hash-b', now(), now() + interval '1 day');

grant usage on schema extensions to hoa_app;

------------------------------------------------------------------------------
-- As hoa_app, scoped to Alpha.
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000002a0', true);

-- ---- Suspensions (D-060) ----

select lives_ok(
  $$ insert into public.owner_login_suspension (id, association_id, person_id, suspended_at, reason)
     values ('00000000-0000-4000-8000-0000000002a7', '00000000-0000-4000-8000-0000000002a0',
             '00000000-0000-4000-8000-0000000002c1', now(), 'Login shared with a tenant') $$,
  'a Manager''s transaction suspends a login with a reason'
);
select throws_ok(
  $$ insert into public.owner_login_suspension (association_id, person_id, suspended_at, reason)
     values ('00000000-0000-4000-8000-0000000002a0', '00000000-0000-4000-8000-0000000002c1', now(), 'Again') $$,
  '23505', null,
  'a login has at most one suspension in force'
);
select throws_ok(
  $$ insert into public.owner_login_suspension (association_id, person_id, suspended_at, reason)
     values ('00000000-0000-4000-8000-0000000002a0', '00000000-0000-4000-8000-0000000002c2', now(), '  ') $$,
  '23514', null,
  'a suspension needs a reason'
);
select throws_ok(
  $$ insert into public.owner_login_suspension (association_id, person_id, suspended_at, reason)
     values ('00000000-0000-4000-8000-0000000002b0', '00000000-0000-4000-8000-0000000002c1', now(), 'Elsewhere') $$,
  '42501', null,
  'a login cannot be suspended in another Association'
);
select throws_ok(
  $$ update public.owner_login_suspension set reason = 'Something else'
     where id = '00000000-0000-4000-8000-0000000002a7' $$,
  '42501', null,
  'a suspension''s reason cannot be changed'
);
select throws_ok(
  $$ update public.owner_login_suspension set lifted_at = now() + interval '1 minute'
     where id = '00000000-0000-4000-8000-0000000002a7' $$,
  '23514', null,
  'lifting a suspension needs a reason'
);
select lives_ok(
  $$ update public.owner_login_suspension set lifted_at = now() + interval '1 minute', lift_reason = 'Spoke to Ada'
     where id = '00000000-0000-4000-8000-0000000002a7' $$,
  'a suspension is lifted with a reason, and the record kept'
);
select lives_ok(
  $$ insert into public.owner_login_suspension (association_id, person_id, suspended_at, reason)
     values ('00000000-0000-4000-8000-0000000002a0', '00000000-0000-4000-8000-0000000002c1',
             now() + interval '2 minutes', 'Shared again') $$,
  'a login can be suspended again once the last is lifted'
);
select throws_ok(
  $$ delete from public.owner_login_suspension $$,
  '42501', null,
  'a suspension cannot be deleted'
);

-- ---- Resetting an owner's second factor (D-126) ----

select throws_ok(
  $$ select secret from people.two_factor $$,
  '42501', null,
  'the app cannot read second factors'
);
select is(
  people.reset_owner_second_factor('00000000-0000-4000-8000-0000000002c1', now()),
  true,
  'an owner''s second factor is reset, saying one was on'
);
select is(
  people.second_factor_enabled('00000000-0000-4000-8000-0000000002c1'),
  false,
  'after the reset the owner signs in without one'
);
select throws_ok(
  $$ select people.reset_owner_second_factor('00000000-0000-4000-8000-0000000002c2', now()) $$,
  '42501', null,
  'a login holding a Manager role anywhere is never reset here'
);
select throws_ok(
  $$ select people.reset_owner_second_factor('00000000-0000-4000-8000-0000000002c3', now()) $$,
  '42501', null,
  'a login with no Owner Area grant in this Association cannot be reset'
);

-- ---- Changing a login e-mail (D-062) ----

select throws_ok(
  $$ update public.login_email_change set confirmed_at = now() where id = '00000000-0000-4000-8000-0000000002a6' $$,
  '42501', null,
  'a request cannot be confirmed except through the function'
);
select lives_ok(
  $$ select people.confirm_login_email_change('00000000-0000-4000-8000-0000000002a6', now()) $$,
  'a request in this Association is confirmed'
);
select is(
  (select email from people.person('00000000-0000-4000-8000-0000000002c1')),
  'ada.new@suspend.pgtap',
  'the login now uses the new address'
);
select throws_ok(
  $$ select people.confirm_login_email_change('00000000-0000-4000-8000-0000000002a6', now()) $$,
  '42501', null,
  'a confirmed request cannot be confirmed again'
);
select throws_ok(
  $$ select people.confirm_login_email_change('00000000-0000-4000-8000-0000000002b6', now()) $$,
  '42501', null,
  'another Association''s request cannot be confirmed here'
);

select * from finish();
rollback;
