-- Mercurius Staff send a new link for a Manager invitation (D-238): only while
-- the Association has no Manager who can sign in (D-175), only for the newest
-- invitation to an address, never for one accepted or withdrawn by a change of
-- Management Firm (D-177). The new invitation replaces the old, so its link
-- stops working, and the resend is Mercurius activity naming the one it replaces.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(22);

-- Alpha has no Manager: two invitations went to Quinn, the older replaced by the
-- newer, now expired; one to Robin is waiting. Beta has a Manager who can sign
-- in. Gamma's firm is about to change. Delta is a demo whose only Manager is
-- fictional. Epsilon has left.
insert into public.association (id, created_at, subdomain, demo, legal_name, display_name, county, time_zone) values
  ('00000000-0000-4000-8000-000115000a01', now(), 'pgtap-resend-a', false, 'Alpha Homeowners'' Association, Inc.', null, 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-000115000b01', now(), 'pgtap-resend-b', false, 'Beta Homeowners'' Association, Inc.', null, 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-000115000c01', now(), 'pgtap-resend-c', false, 'Gamma Homeowners'' Association, Inc.', null, 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-000115000d01', now(), 'pgtap-resend-d', true, 'Delta Homeowners'' Association, Inc.', null, 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-000115000e01', now(), 'pgtap-resend-e', false, 'Epsilon Homeowners'' Association, Inc.', null, 'Lee', 'America/New_York');
insert into staff."user" (id, name, email, two_factor_enabled) values
  ('00000000-0000-4000-8000-000115000f01', 'Sam Staff', 'sam@pgtap-resend.test', true);
insert into public.association_departure (association_id, left_at, authorising_director, written_instruction, recorded_by_staff_id) values
  ('00000000-0000-4000-8000-000115000e01', now(), 'A Director', 'Letter', '00000000-0000-4000-8000-000115000f01');
insert into people."user" (id, name, email) values
  ('00000000-0000-4000-8000-000115000b02', 'Bailey Manager', 'bailey@pgtap-resend.test'),
  ('00000000-0000-4000-8000-000115000c02', 'Cameron Manager', 'cameron@pgtap-resend.test');
select people.create_fictional_person('00000000-0000-4000-8000-000115000d02', 'Dana Whitfield', 'dana@pgtap-resend.example.com', now());
insert into public.manager_role (association_id, person_id, granted_at) values
  ('00000000-0000-4000-8000-000115000b01', '00000000-0000-4000-8000-000115000b02', now()),
  ('00000000-0000-4000-8000-000115000c01', '00000000-0000-4000-8000-000115000c02', now()),
  ('00000000-0000-4000-8000-000115000d01', '00000000-0000-4000-8000-000115000d02', now());
insert into public.manager_invitation (id, association_id, email, token_hash, invited_at, expires_at) values
  ('00000000-0000-4000-8000-000115000a11', '00000000-0000-4000-8000-000115000a01', 'quinn@pgtap-resend.test', 'pgtap-resend-a11',
   now() - interval '10 days', now() - interval '3 days'),
  ('00000000-0000-4000-8000-000115000a12', '00000000-0000-4000-8000-000115000a01', 'quinn@pgtap-resend.test', 'pgtap-resend-a12',
   now() - interval '9 days', now() - interval '2 days'),
  ('00000000-0000-4000-8000-000115000a13', '00000000-0000-4000-8000-000115000a01', 'robin@pgtap-resend.test', 'pgtap-resend-a13',
   now() - interval '1 day', now() + interval '6 days'),
  ('00000000-0000-4000-8000-000115000b11', '00000000-0000-4000-8000-000115000b01', 'skyler@pgtap-resend.test', 'pgtap-resend-b11',
   now() - interval '1 day', now() + interval '6 days'),
  ('00000000-0000-4000-8000-000115000c11', '00000000-0000-4000-8000-000115000c01', 'taylor@pgtap-resend.test', 'pgtap-resend-c11',
   now() - interval '1 day', now() + interval '6 days'),
  ('00000000-0000-4000-8000-000115000d11', '00000000-0000-4000-8000-000115000d01', 'presenter@pgtap-resend.test', 'pgtap-resend-d11',
   now() - interval '1 day', now() + interval '6 days'),
  ('00000000-0000-4000-8000-000115000e11', '00000000-0000-4000-8000-000115000e01', 'uma@pgtap-resend.test', 'pgtap-resend-e11',
   now() - interval '1 day', now() + interval '6 days');

grant usage on schema extensions to hoa_staff;

set local role hoa_staff;

------------------------------------------------------------------------------
-- What staff see
------------------------------------------------------------------------------

select results_eq(
  $$ select association_id, can_sign_in from staff_console.association_manager
     where association_id in ('00000000-0000-4000-8000-000115000b01', '00000000-0000-4000-8000-000115000d01')
     order by association_id $$,
  $$ values ('00000000-0000-4000-8000-000115000b01'::uuid, true), ('00000000-0000-4000-8000-000115000d01'::uuid, false) $$,
  'staff see whether each Manager can sign in, so a fictional demo Manager doesn''t count'
);

------------------------------------------------------------------------------
-- Sending a new link while there is no Manager who can sign in
------------------------------------------------------------------------------

select isnt(
  (select invitation_id from staff_console.resend_manager_invitation(
     '00000000-0000-4000-8000-000115000f01', now(), '00000000-0000-4000-8000-000115000a01',
     '00000000-0000-4000-8000-000115000a12', 'pgtap-resend-a12-new', now() + interval '7 days',
     'You''re invited', 'Open [one-time link, left out of this copy]', false)),
  null,
  'staff send a new link for an expired invitation when there is no Manager'
);
select isnt(
  (select message_id from staff_console.resend_manager_invitation(
     '00000000-0000-4000-8000-000115000f01', now(), '00000000-0000-4000-8000-000115000a01',
     '00000000-0000-4000-8000-000115000a13', 'pgtap-resend-a13-new', now() + interval '7 days',
     'You''re invited', 'Open [one-time link, left out of this copy]', false)),
  null,
  'staff send a new link for a waiting invitation, with a message to deliver'
);
select results_eq(
  $$ select email, replaced from staff_console.manager_invitation
     where id in ('00000000-0000-4000-8000-000115000a12', '00000000-0000-4000-8000-000115000a13') order by email $$,
  $$ values ('quinn@pgtap-resend.test', true), ('robin@pgtap-resend.test', true) $$,
  'each old invitation is replaced by the new one, so its link stops working'
);
select results_eq(
  $$ select email, expires_at > now(), replaced from staff_console.manager_invitation
     where association_id = '00000000-0000-4000-8000-000115000a01'
       and id not in ('00000000-0000-4000-8000-000115000a11', '00000000-0000-4000-8000-000115000a12', '00000000-0000-4000-8000-000115000a13')
     order by email $$,
  $$ values ('quinn@pgtap-resend.test', true, false), ('robin@pgtap-resend.test', true, false) $$,
  'each new invitation goes to the same address and is open'
);

------------------------------------------------------------------------------
-- What is refused
------------------------------------------------------------------------------

select throws_ok(
  $$ select staff_console.resend_manager_invitation(
       '00000000-0000-4000-8000-000115000f01', now(), '00000000-0000-4000-8000-000115000a01',
       '00000000-0000-4000-8000-000115000a11', 'pgtap-resend-refused-1', now() + interval '7 days', 'S', 'B', false) $$,
  '23514', null,
  'an invitation that isn''t the newest to its address is refused'
);
select throws_ok(
  $$ select staff_console.resend_manager_invitation(
       '00000000-0000-4000-8000-000115000f01', now(), '00000000-0000-4000-8000-000115000a01',
       '00000000-0000-4000-8000-000115000a12', 'pgtap-resend-refused-2', now() + interval '7 days', 'S', 'B', false) $$,
  '23514', null,
  'an invitation just resent is no longer the newest, so it isn''t resent twice'
);
select throws_ok(
  $$ select staff_console.resend_manager_invitation(
       '00000000-0000-4000-8000-000115000f01', now(), '00000000-0000-4000-8000-000115000b01',
       '00000000-0000-4000-8000-000115000b11', 'pgtap-resend-refused-3', now() + interval '7 days', 'S', 'B', false) $$,
  '23514', 'The Association has a Manager who can sign in, so resending is theirs from the Workspace',
  'refused once the Association has a Manager who can sign in'
);
select throws_ok(
  $$ select staff_console.resend_manager_invitation(
       '00000000-0000-4000-8000-000115000f01', now(), '00000000-0000-4000-8000-000115000a01',
       '00000000-0000-4000-8000-000115000b11', 'pgtap-resend-refused-4', now() + interval '7 days', 'S', 'B', false) $$,
  'P0002', null,
  'an invitation of another Association is no such invitation'
);
select throws_ok(
  $$ select staff_console.resend_manager_invitation(
       '00000000-0000-4000-8000-000115000f01', now(), '00000000-0000-4000-8000-000115000e01',
       '00000000-0000-4000-8000-000115000e11', 'pgtap-resend-refused-5', now() + interval '7 days', 'S', 'B', false) $$,
  '23514', 'The Association has left Mercurius HOA, so its records are read-only',
  'nothing is resent for an Association that has left'
);
select throws_ok(
  $$ select staff_console.resend_manager_invitation(
       '00000000-0000-4000-8000-000115000b02', now(), '00000000-0000-4000-8000-000115000a01',
       '00000000-0000-4000-8000-000115000a13', 'pgtap-resend-refused-6', now() + interval '7 days', 'S', 'B', false) $$,
  '42501', null,
  'only a staff member sends a new link'
);

------------------------------------------------------------------------------
-- A change of Management Firm: what it withdrew is never resent, its own
-- invitation to the incoming Manager is
------------------------------------------------------------------------------

select lives_ok(
  $$ select staff_console.change_management_firm('00000000-0000-4000-8000-000115000f01', now(),
       '00000000-0000-4000-8000-000115000c01', 'Dana Director', gen_random_uuid(),
       '00000000-0000-4000-8000-000115000c01/' || gen_random_uuid(), 'application/pdf', 10, repeat('a', 64), 'letter.pdf',
       'New Firm', '', '', '', 'incoming@pgtap-resend.test', 'pgtap-resend-c-incoming', now() + interval '7 days',
       'Subject', 'Body', false) $$,
  'staff record a change of Management Firm, which removes Cameron'
);
select throws_ok(
  $$ select staff_console.resend_manager_invitation(
       '00000000-0000-4000-8000-000115000f01', now(), '00000000-0000-4000-8000-000115000c01',
       '00000000-0000-4000-8000-000115000c11', 'pgtap-resend-refused-7', now() + interval '7 days', 'S', 'B', false) $$,
  '23514', 'A change of Management Firm withdrew the invitation, so it is never resent',
  'an invitation withdrawn by a change of Management Firm is refused'
);
select isnt(
  (select invitation_id from staff_console.resend_manager_invitation(
     '00000000-0000-4000-8000-000115000f01', now(), '00000000-0000-4000-8000-000115000c01',
     (select id from staff_console.manager_invitation where email = 'incoming@pgtap-resend.test'),
     'pgtap-resend-c-incoming-new', now() + interval '7 days', 'S', 'B', false)),
  null,
  'the incoming Manager''s invitation is resent while no Manager can sign in'
);

------------------------------------------------------------------------------
-- A demo whose only Manager is fictional has no Manager who can sign in
------------------------------------------------------------------------------

select is(
  (select message_id from staff_console.resend_manager_invitation(
     '00000000-0000-4000-8000-000115000f01', now(), '00000000-0000-4000-8000-000115000d01',
     '00000000-0000-4000-8000-000115000d11', 'pgtap-resend-d11-new', now() + interval '7 days', 'S', 'B', true)),
  null,
  'a demo with only its fictional Manager is resent to, with a withheld message to deliver'
);

reset role;

------------------------------------------------------------------------------
-- Mercurius activity, and an acceptance
------------------------------------------------------------------------------

select results_eq(
  $$ select actor_kind, actor_id, actor_name, detail->>'email', detail->>'replaces'
     from public.audit_log
     where association_id = '00000000-0000-4000-8000-000115000a01' and command = 'manager.resend_invitation'
     order by detail->>'email' $$,
  $$ values
       ('staff', '00000000-0000-4000-8000-000115000f01'::uuid, 'Sam Staff', 'quinn@pgtap-resend.test', '00000000-0000-4000-8000-000115000a12'),
       ('staff', '00000000-0000-4000-8000-000115000f01'::uuid, 'Sam Staff', 'robin@pgtap-resend.test', '00000000-0000-4000-8000-000115000a13') $$,
  'each resend is Mercurius activity naming the invitation it replaces'
);
select results_eq(
  $$ select (detail->>'invitationId')::uuid from public.audit_log
     where association_id = '00000000-0000-4000-8000-000115000a01' and command = 'manager.resend_invitation'
       and detail->>'email' = 'quinn@pgtap-resend.test' $$,
  $$ select id from public.manager_invitation where token_hash = 'pgtap-resend-a12-new' $$,
  'the entry names the new invitation'
);
select results_eq(
  $$ select kind, recipients, withheld from public.email_message
     where association_id = '00000000-0000-4000-8000-000115000a01' order by recipients $$,
  $$ values ('manager_invitation', array['quinn@pgtap-resend.test'], null::text),
            ('manager_invitation', array['robin@pgtap-resend.test'], null::text) $$,
  'each new link''s e-mail is kept'
);
select is(
  (select withheld from public.email_message where association_id = '00000000-0000-4000-8000-000115000d01'),
  'demonstration',
  'a demo''s e-mail is withheld as a demonstration''s'
);
select is(
  (select count(*)::int from public.manager_invitation where token_hash like 'pgtap-resend-refused-%'),
  0,
  'a refused resend writes no invitation'
);

-- Once Quinn accepts, Robin's link can't be resent from the Staff Console.
insert into people."user" (id, name, email) values
  ('00000000-0000-4000-8000-000115000a02', 'Quinn Manager', 'quinn@pgtap-resend.test');
insert into public.manager_role (association_id, person_id, granted_at, invitation_id) values
  ('00000000-0000-4000-8000-000115000a01', '00000000-0000-4000-8000-000115000a02', now(),
   (select id from public.manager_invitation where token_hash = 'pgtap-resend-a12-new'));
set local role hoa_staff;
select throws_ok(
  $$ select staff_console.resend_manager_invitation(
       '00000000-0000-4000-8000-000115000f01', now(), '00000000-0000-4000-8000-000115000a01',
       (select id from staff_console.manager_invitation where email = 'quinn@pgtap-resend.test' and accepted),
       'pgtap-resend-refused-8', now() + interval '7 days', 'S', 'B', false) $$,
  '23514', 'The invitation has been accepted',
  'an accepted invitation is refused'
);
select throws_ok(
  $$ select staff_console.resend_manager_invitation(
       '00000000-0000-4000-8000-000115000f01', now(), '00000000-0000-4000-8000-000115000a01',
       (select id from staff_console.manager_invitation where email = 'robin@pgtap-resend.test' and not replaced),
       'pgtap-resend-refused-9', now() + interval '7 days', 'S', 'B', false) $$,
  '23514', 'The Association has a Manager who can sign in, so resending is theirs from the Workspace',
  'once a Manager has accepted, resending is theirs from the Workspace'
);

select * from finish();
rollback;
