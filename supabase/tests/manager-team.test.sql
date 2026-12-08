-- The Manager team (D-067, D-126): a removal is an insert-only record that ends
-- access at once and lets the person be invited back; a person holds one current
-- role per Association; a change of Management Firm, by staff only, removes every
-- Manager, withdraws earlier invitations and invites the incoming one; and a
-- staff reset of a Manager's second factor is Mercurius activity on each of
-- their Associations.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(37);

-- Alpha has two Managers, Casey and Drew; Drew also manages Beta. Gamma has left.
insert into public.association (id, created_at, subdomain, demo, legal_name, display_name, county, time_zone, firm_name, firm_phone) values
  ('00000000-0000-4000-8000-0000000007a1', now(), 'pgtap-team-a', false, 'Alpha Homeowners'' Association, Inc.', 'Alpha', 'Lee', 'America/New_York', 'Old Firm', '239-555-0100'),
  ('00000000-0000-4000-8000-0000000007b1', now(), 'pgtap-team-b', false, 'Beta Homeowners'' Association, Inc.', 'Beta', 'Lee', 'America/New_York', null, null),
  ('00000000-0000-4000-8000-0000000007c1', now(), 'pgtap-team-c', false, 'Gamma Homeowners'' Association, Inc.', 'Gamma', 'Lee', 'America/New_York', null, null);
insert into public.association_departure (association_id, left_at, authorising_director, written_instruction, recorded_by_staff_id) values
  ('00000000-0000-4000-8000-0000000007c1', now(), 'A Director', 'Letter', '00000000-0000-4000-8000-0000000007e1');
insert into people."user" (id, name, email, two_factor_enabled) values
  ('00000000-0000-4000-8000-0000000007d1', 'Casey Manager', 'casey@pgtap-team.test', true),
  ('00000000-0000-4000-8000-0000000007d2', 'Drew Manager', 'drew@pgtap-team.test', true),
  ('00000000-0000-4000-8000-0000000007d3', 'Ellis Outsider', 'ellis@pgtap-team.test', false);
insert into people.two_factor (secret, backup_codes, user_id) values
  ('secret', 'codes', '00000000-0000-4000-8000-0000000007d2');
insert into people.session (expires_at, token, user_id) values
  (now() + interval '1 day', 'drew-token', '00000000-0000-4000-8000-0000000007d2');
insert into public.manager_role (id, association_id, person_id, granted_at) values
  ('00000000-0000-4000-8000-0000000007f1', '00000000-0000-4000-8000-0000000007a1', '00000000-0000-4000-8000-0000000007d1', now() - interval '2 days'),
  ('00000000-0000-4000-8000-0000000007f2', '00000000-0000-4000-8000-0000000007a1', '00000000-0000-4000-8000-0000000007d2', now() - interval '2 days'),
  ('00000000-0000-4000-8000-0000000007f3', '00000000-0000-4000-8000-0000000007b1', '00000000-0000-4000-8000-0000000007d2', now() - interval '2 days');
-- An invitation the outgoing firm sent, still open.
insert into public.manager_invitation (id, association_id, email, token_hash, invited_at, expires_at) values
  ('00000000-0000-4000-8000-0000000007a9', '00000000-0000-4000-8000-0000000007a1', 'friend@pgtap-team.test', 'pgtap-team-old',
   now() - interval '1 day', now() + interval '6 days');
insert into staff."user" (id, name, email, two_factor_enabled) values
  ('00000000-0000-4000-8000-0000000007e1', 'Sam Staff', 'sam@pgtap-team.test', true);

grant usage on schema extensions to hoa_staff, hoa_app;

------------------------------------------------------------------------------
-- A Manager removes another (the app role, in scope)
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000007a1', true);

select results_eq(
  $$ select person_id from public.current_manager_role order by person_id $$,
  $$ values ('00000000-0000-4000-8000-0000000007d1'::uuid), ('00000000-0000-4000-8000-0000000007d2'::uuid) $$,
  'both Managers are current'
);
select lives_ok(
  $$ insert into public.manager_removal (manager_role_id, association_id, removed_at, reason)
     values ('00000000-0000-4000-8000-0000000007f2', '00000000-0000-4000-8000-0000000007a1', now(), 'Left the firm') $$,
  'the app role records a removal'
);
select results_eq(
  $$ select person_id from public.current_manager_role $$,
  $$ values ('00000000-0000-4000-8000-0000000007d1'::uuid) $$,
  'a removed Manager is no longer current'
);
select is(
  (select count(*)::int from public.manager_role),
  2,
  'the removed Manager''s role stays, so their name stays on their history'
);
select results_eq(
  $$ select id from public.managed_associations('00000000-0000-4000-8000-0000000007d2') $$,
  $$ values ('00000000-0000-4000-8000-0000000007b1'::uuid) $$,
  'the removed Manager loses this Association at once, and keeps their others'
);
select ok(public.holds_any_manager_role('00000000-0000-4000-8000-0000000007d2'), 'they still manage Beta');
select throws_ok(
  $$ insert into public.manager_removal (manager_role_id, association_id, removed_at, reason)
     values ('00000000-0000-4000-8000-0000000007f2', '00000000-0000-4000-8000-0000000007a1', now(), 'Again') $$,
  '23505', null,
  'a role is removed only once'
);
select throws_ok(
  $$ insert into public.manager_removal (manager_role_id, association_id, removed_at, reason)
     values ('00000000-0000-4000-8000-0000000007f3', '00000000-0000-4000-8000-0000000007b1', now(), 'Out of scope') $$,
  '42501', null,
  'a removal in another Association is refused'
);
select throws_ok(
  $$ insert into public.manager_removal (manager_role_id, association_id, removed_at, reason)
     values ('00000000-0000-4000-8000-0000000007f1', '00000000-0000-4000-8000-0000000007a1', now(), '  ') $$,
  '23514', null,
  'a removal needs a reason'
);
select throws_ok($$ delete from public.manager_removal $$, '42501', null, 'a removal can''t be deleted');
select throws_ok($$ update public.manager_removal set reason = 'Other' $$, '42501', null, 'a removal can''t be changed');

select throws_ok(
  $$ insert into public.manager_role (association_id, person_id, granted_at)
     values ('00000000-0000-4000-8000-0000000007a1', '00000000-0000-4000-8000-0000000007d1', now()) $$,
  '23505', null,
  'a person holds one current role per Association'
);
select lives_ok(
  $$ insert into public.manager_role (association_id, person_id, granted_at)
     values ('00000000-0000-4000-8000-0000000007a1', '00000000-0000-4000-8000-0000000007d2', now()) $$,
  'a removed Manager may be given a new role'
);
select is(
  (select count(*)::int from public.current_manager_role),
  2,
  'and is current again'
);
select throws_ok(
  $$ insert into public.management_firm_change (association_id, changed_at, authorising_director,
       instruction_file_id, incoming_firm_name, incoming_invitation_id, recorded_by_staff_id)
     values ('00000000-0000-4000-8000-0000000007a1', now(), 'D', gen_random_uuid(), 'F',
       '00000000-0000-4000-8000-0000000007a9', gen_random_uuid()) $$,
  '42501', null,
  'only the Staff Console''s function records a change of Management Firm'
);
reset role;

-- Gamma has no Managers; give it one, then check the read-only refusal.
insert into public.manager_role (id, association_id, person_id, granted_at) values
  ('00000000-0000-4000-8000-0000000007f4', '00000000-0000-4000-8000-0000000007c1', '00000000-0000-4000-8000-0000000007d3', now());
set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000007c1', true);
select throws_ok(
  $$ insert into public.manager_removal (manager_role_id, association_id, removed_at, reason)
     values ('00000000-0000-4000-8000-0000000007f4', '00000000-0000-4000-8000-0000000007c1', now(), 'Late') $$,
  '42501', null,
  'nothing is removed once the Association has left'
);
select set_config('app.association_id', '', true);
reset role;

------------------------------------------------------------------------------
-- The Staff Console role reads none of it directly
------------------------------------------------------------------------------

set local role hoa_staff;
select throws_ok($$ select 1 from public.manager_removal $$, '42501', null, 'staff can''t read removals directly');
select throws_ok($$ select 1 from public.current_manager_role $$, '42501', null, 'staff can''t read roles directly');
select throws_ok($$ select 1 from public.management_firm_change $$, '42501', null,
  'staff can''t read firm changes directly');
select results_eq(
  $$ select name from staff_console.association_manager where association_id = '00000000-0000-4000-8000-0000000007a1' order by name $$,
  $$ values ('Casey Manager'::text), ('Drew Manager'::text) $$,
  'staff see only current Managers'
);
reset role;

------------------------------------------------------------------------------
-- A change of Management Firm (staff only)
------------------------------------------------------------------------------

set local role hoa_staff;
select throws_ok(
  $$ select staff_console.change_management_firm('00000000-0000-4000-8000-0000000007e9', now(),
       '00000000-0000-4000-8000-0000000007a1', 'Dana Director', gen_random_uuid(),
       '00000000-0000-4000-8000-0000000007a1/' || gen_random_uuid(), 'application/pdf', 10, repeat('a', 64), 'letter.pdf',
       'New Firm', '', '', '', 'incoming@pgtap-team.test', 'pgtap-team-new', now() + interval '7 days',
       'Subject', 'Body', false) $$,
  '42501', null,
  'only a staff member records a change of Management Firm'
);
select throws_ok(
  $$ select staff_console.change_management_firm('00000000-0000-4000-8000-0000000007e1', now(),
       '00000000-0000-4000-8000-0000000007a1', 'Dana Director', gen_random_uuid(),
       '00000000-0000-4000-8000-0000000007a1/' || gen_random_uuid(), 'application/pdf', 10, repeat('a', 64), 'letter.pdf',
       'New Firm', '', '', '', 'casey@pgtap-team.test', 'pgtap-team-new', now() + interval '7 days',
       'Subject', 'Body', false) $$,
  '23505', null,
  'a current Manager can''t be the incoming Manager'
);
select throws_ok(
  $$ select staff_console.change_management_firm('00000000-0000-4000-8000-0000000007e1', now(),
       '00000000-0000-4000-8000-0000000007c1', 'Dana Director', gen_random_uuid(),
       '00000000-0000-4000-8000-0000000007c1/' || gen_random_uuid(), 'application/pdf', 10, repeat('a', 64), 'letter.pdf',
       'New Firm', '', '', '', 'incoming@pgtap-team.test', 'pgtap-team-new', now() + interval '7 days',
       'Subject', 'Body', false) $$,
  '23514', null,
  'an Association that has left can''t change firm'
);
select lives_ok(
  $$ select staff_console.change_management_firm('00000000-0000-4000-8000-0000000007e1', now(),
       '00000000-0000-4000-8000-0000000007a1', 'Dana Director', '00000000-0000-4000-8000-0000000007aa',
       '00000000-0000-4000-8000-0000000007a1/00000000-0000-4000-8000-0000000007aa', 'application/pdf', 10, repeat('a', 64),
       'letter.pdf', 'New Firm', '1 Main St', '239-555-0199', 'Office@NewFirm.test', 'incoming@pgtap-team.test',
       'pgtap-team-new', now() + interval '7 days', 'Subject', 'Body', false) $$,
  'staff record a change of Management Firm'
);
select results_eq(
  $$ select status from (
       select case when withdrawn then 'withdrawn' when accepted then 'accepted' else 'open' end as status, email
       from staff_console.manager_invitation where association_id = '00000000-0000-4000-8000-0000000007a1'
     ) i order by email $$,
  $$ values ('withdrawn'::text), ('open'::text) $$,
  'the outgoing firm''s invitation is withdrawn; the incoming Manager''s is open'
);
select is_empty(
  $$ select 1 from staff_console.association_manager where association_id = '00000000-0000-4000-8000-0000000007a1' $$,
  'every outgoing Manager is removed'
);
select results_eq(
  $$ select authorising_director, instruction_file_name, outgoing_firm_name, incoming_firm_name, incoming_manager_email
     from staff_console.management_firm_change where association_id = '00000000-0000-4000-8000-0000000007a1' $$,
  $$ values ('Dana Director'::text, 'letter.pdf'::text, 'Old Firm'::text, 'New Firm'::text, 'incoming@pgtap-team.test'::text) $$,
  'staff see the change, with its instruction file'
);
reset role;

select results_eq(
  $$ select firm_name, firm_address, firm_phone, firm_email from public.association
     where id = '00000000-0000-4000-8000-0000000007a1' $$,
  $$ values ('New Firm'::text, '1 Main St'::text, '239-555-0199'::text, 'office@newfirm.test'::text) $$,
  'the firm on file is replaced'
);
select results_eq(
  $$ select count(*)::int, min(reason) from public.manager_removal m
     join public.management_firm_change f on f.id = m.firm_change_id
     where m.association_id = '00000000-0000-4000-8000-0000000007a1' $$,
  $$ values (2, 'The Management Firm changed, on Dana Director''s written instruction.'::text) $$,
  'each outgoing Manager''s removal names the change'
);
select results_eq(
  $$ select command, detail->>'authorisingDirector', detail->>'instructionFileName', jsonb_array_length(detail->'removedManagers'),
       detail->>'email'
     from public.audit_log where association_id = '00000000-0000-4000-8000-0000000007a1' and command = 'association.change_firm' $$,
  $$ values ('association.change_firm'::text, 'Dana Director'::text, 'letter.pdf'::text, 2, 'incoming@pgtap-team.test'::text) $$,
  'the change is one Mercurius activity entry'
);
select ok(
  exists (select 1 from public.stored_file where id = '00000000-0000-4000-8000-0000000007aa'
    and association_id = '00000000-0000-4000-8000-0000000007a1' and file_name = 'letter.pdf'),
  'the instruction is kept as a file of the Association'
);

------------------------------------------------------------------------------
-- A staff reset of a Manager's second factor
------------------------------------------------------------------------------

set local role hoa_staff;
select throws_ok(
  $$ select staff_console.reset_manager_second_factor('00000000-0000-4000-8000-0000000007e1', now(),
       '00000000-0000-4000-8000-0000000007d2', '  ') $$,
  '23514', null,
  'a reset needs the phone check'
);
select throws_ok(
  $$ select staff_console.reset_manager_second_factor('00000000-0000-4000-8000-0000000007e1', now(),
       '00000000-0000-4000-8000-0000000007d1', 'Phoned the firm') $$,
  'P0002', null,
  'someone who manages nothing now is not reset'
);
select throws_ok(
  $$ select staff_console.reset_manager_second_factor('00000000-0000-4000-8000-0000000007e9', now(),
       '00000000-0000-4000-8000-0000000007d2', 'Phoned the firm') $$,
  '42501', null,
  'only a staff member resets a Manager''s second factor'
);
select is(
  staff_console.reset_manager_second_factor('00000000-0000-4000-8000-0000000007e1', now(),
    '00000000-0000-4000-8000-0000000007d2', 'Phoned Jordan at Old Firm, 239-555-0100'),
  1,
  'staff reset a Manager''s second factor'
);
reset role;

select results_eq(
  $$ select u.two_factor_enabled,
       exists (select 1 from people.two_factor t where t.user_id = u.id),
       exists (select 1 from people.session s where s.user_id = u.id)
     from people."user" u where u.id = '00000000-0000-4000-8000-0000000007d2' $$,
  $$ values (false, false, false) $$,
  'their authenticator, backup codes and sessions are gone'
);
select results_eq(
  $$ select association_id, detail->>'phoneCheck' from public.audit_log where command = 'manager.reset_second_factor'
     and detail->>'personId' = '00000000-0000-4000-8000-0000000007d2' $$,
  $$ values ('00000000-0000-4000-8000-0000000007b1'::uuid, 'Phoned Jordan at Old Firm, 239-555-0100'::text) $$,
  'the reset is Mercurius activity on each Association they manage now, with the phone check'
);

select * from finish();
rollback;
