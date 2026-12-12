-- Mercurius Staff invite and remove one another from the Staff Console (D-247).
-- The Staff Console's role writes invitations, acceptances and removals only
-- through its functions, each with one audit entry that belongs to no
-- Association, so none of it is Mercurius activity.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(39);

insert into staff."user" (id, name, email, two_factor_enabled) values
  ('00000000-0000-4000-8000-0000000007a1', 'Sam Staff', 'sam@pgtap-invite.mercurius.test', true),
  ('00000000-0000-4000-8000-0000000007a2', 'Riley Staff', 'riley@pgtap-invite.mercurius.test', true);
insert into staff.account (account_id, provider_id, user_id, password) values
  ('00000000-0000-4000-8000-0000000007a2', 'credential', '00000000-0000-4000-8000-0000000007a2', 'old-hash');
insert into staff.two_factor (secret, backup_codes, user_id) values
  ('secret', 'codes', '00000000-0000-4000-8000-0000000007a2');
insert into staff.session (expires_at, token, user_id) values
  (now() + interval '1 day', 'pgtap-invite-riley-session', '00000000-0000-4000-8000-0000000007a2');
select staff.create_fictional_member('00000000-0000-4000-8000-0000000007a3', 'Morgan Fictional', 'morgan-invite@example.com', now());

grant usage on schema extensions to hoa_staff, hoa_staff_auth, hoa_app;

-- The message an invitation returns, for recording its hand-over.
create temp table invited_message (message_id uuid) on commit drop;
grant select, insert on invited_message to hoa_staff;

set local role hoa_staff;

------------------------------------------------------------------------------
-- Inviting, sending a new link and withdrawing
------------------------------------------------------------------------------

select lives_ok(
  $$ select staff_console.invite_staff_member(
       '00000000-0000-4000-8000-0000000007a1', '2031-02-01T09:00:00Z', ' Alex New ', ' Alex@PGTAP-Invite.Mercurius.test ',
       'pgtap-hash-a1', '2031-02-08T09:00:00Z', 'Invited', 'Body') $$,
  'a staff member invites a colleague'
);
select results_eq(
  $$ select name, email, invited_by_name, accepted, withdrawn, replaced, restores
     from staff_console.staff_invitation where email = 'alex@pgtap-invite.mercurius.test' $$,
  $$ values ('Alex New', 'alex@pgtap-invite.mercurius.test', 'Sam Staff', false, false, false, false) $$,
  'the invitation is kept under its address in lower case, with its name and who sent it'
);
select throws_ok(
  $$ select staff_console.invite_staff_member(
       '00000000-0000-4000-8000-0000000007a1', '2031-02-01T09:00:00Z', 'Riley', 'riley@pgtap-invite.mercurius.test',
       'pgtap-hash-x1', '2031-02-08T09:00:00Z', 'Invited', 'Body') $$,
  '23505', null,
  'an address with a staff login is refused'
);
select throws_ok(
  $$ select staff_console.invite_staff_member(
       '00000000-0000-4000-8000-0000000007a1', '2031-02-01T09:00:00Z', 'Morgan', 'morgan-invite@example.com',
       'pgtap-hash-x2', '2031-02-08T09:00:00Z', 'Invited', 'Body') $$,
  '23514', null,
  'the fictional staff actor is refused'
);

select lives_ok(
  $$ select staff_console.resend_staff_invitation(
       '00000000-0000-4000-8000-0000000007a2', '2031-02-02T09:00:00Z',
       (select id from staff_console.staff_invitation where email = 'alex@pgtap-invite.mercurius.test'),
       'pgtap-hash-a2', '2031-02-09T09:00:00Z', 'Invited again', 'Body') $$,
  'any staff member sends a new link'
);
select results_eq(
  $$ select name, replaced, invited_by_name from staff_console.staff_invitation
     where email = 'alex@pgtap-invite.mercurius.test' order by invited_at $$,
  $$ values ('Alex New', true, 'Sam Staff'), ('Alex New', false, 'Riley Staff') $$,
  'the new link replaces the old one, for the same name'
);
select throws_ok(
  $$ select staff_console.resend_staff_invitation(
       '00000000-0000-4000-8000-0000000007a1', '2031-02-02T09:00:00Z',
       (select id from staff_console.staff_invitation where email = 'alex@pgtap-invite.mercurius.test' and replaced),
       'pgtap-hash-x3', '2031-02-09T09:00:00Z', 'Invited', 'Body') $$,
  '23514', null,
  'a replaced invitation is not resent'
);
select throws_ok(
  $$ select staff_console.accept_staff_invitation('2031-02-02T10:00:00Z', 'pgtap-hash-a1', gen_random_uuid(), 'hash') $$,
  '23514', null,
  'the replaced link is refused'
);

select lives_ok(
  $$ select staff_console.withdraw_staff_invitation(
       '00000000-0000-4000-8000-0000000007a1', '2031-02-03T09:00:00Z',
       (select id from staff_console.staff_invitation where email = 'alex@pgtap-invite.mercurius.test' and not replaced)) $$,
  'a staff member withdraws an invitation'
);
select throws_ok(
  $$ select staff_console.withdraw_staff_invitation(
       '00000000-0000-4000-8000-0000000007a1', '2031-02-03T09:00:00Z',
       (select id from staff_console.staff_invitation where email = 'alex@pgtap-invite.mercurius.test' and not replaced)) $$,
  '23514', null,
  'it is withdrawn once'
);
select throws_ok(
  $$ select staff_console.accept_staff_invitation('2031-02-03T10:00:00Z', 'pgtap-hash-a2', gen_random_uuid(), 'hash') $$,
  '23514', null,
  'the withdrawn link is refused'
);
select throws_ok(
  $$ select staff_console.accept_staff_invitation('2031-02-03T10:00:00Z', 'pgtap-hash-nothing', gen_random_uuid(), 'hash') $$,
  'P0002', null,
  'a link matching no invitation is refused'
);

------------------------------------------------------------------------------
-- Accepting
------------------------------------------------------------------------------

select staff_console.invite_staff_member(
  '00000000-0000-4000-8000-0000000007a1', '2031-02-04T09:00:00Z', 'Blake New', 'blake@pgtap-invite.mercurius.test',
  'pgtap-hash-b1', '2031-02-11T09:00:00Z', 'Invited', 'Body');
select throws_ok(
  $$ select staff_console.accept_staff_invitation('2031-02-11T09:00:00Z', 'pgtap-hash-b1', gen_random_uuid(), 'hash') $$,
  '23514', null,
  'an expired link is refused'
);

select staff_console.invite_staff_member(
  '00000000-0000-4000-8000-0000000007a1', '2031-02-04T09:00:00Z', 'Casey New', 'casey@pgtap-invite.mercurius.test',
  'pgtap-hash-c1', '2031-02-11T09:00:00Z', 'Invited', 'Body');
select is(
  staff_console.accept_staff_invitation(
    '2031-02-05T09:00:00Z', 'pgtap-hash-c1', '00000000-0000-4000-8000-0000000007c1', 'casey-hash'),
  '00000000-0000-4000-8000-0000000007c1'::uuid,
  'accepting makes a login with the id the app chose'
);
select results_eq(
  $$ select name, email, two_factor_enabled, sign_in_disabled, removed_at
     from staff_console.staff_member where id = '00000000-0000-4000-8000-0000000007c1' $$,
  $$ values ('Casey New', 'casey@pgtap-invite.mercurius.test', false, false, null::timestamptz) $$,
  'the new login can sign in, and sets up an authenticator at its first sign-in'
);
select throws_ok(
  $$ select staff_console.accept_staff_invitation('2031-02-05T10:00:00Z', 'pgtap-hash-c1', gen_random_uuid(), 'hash') $$,
  '23514', null,
  'a link is accepted once'
);

------------------------------------------------------------------------------
-- Removing
------------------------------------------------------------------------------

select throws_ok(
  $$ select staff_console.remove_staff_member(
       '00000000-0000-4000-8000-0000000007a1', '2031-02-06T09:00:00Z', '00000000-0000-4000-8000-0000000007a1') $$,
  '42501', null,
  'nobody removes themselves'
);
select throws_ok(
  $$ select staff_console.remove_staff_member(
       '00000000-0000-4000-8000-0000000007a1', '2031-02-06T09:00:00Z', '00000000-0000-4000-8000-0000000007a3') $$,
  '23514', null,
  'the fictional staff actor is not removed'
);
select lives_ok(
  $$ select staff_console.remove_staff_member(
       '00000000-0000-4000-8000-0000000007a1', '2031-02-06T09:00:00Z', '00000000-0000-4000-8000-0000000007a2') $$,
  'a staff member removes a colleague'
);
select results_eq(
  $$ select name, sign_in_disabled, removed_at, removed_by_name, fictional
     from staff_console.staff_member where id = '00000000-0000-4000-8000-0000000007a2' $$,
  $$ values ('Riley Staff', true, '2031-02-06T09:00:00Z'::timestamptz, 'Sam Staff', false) $$,
  'the login is kept, with sign-in disabled, when and by whom; a removed staff member is not fictional'
);
select throws_ok(
  $$ select staff_console.remove_staff_member(
       '00000000-0000-4000-8000-0000000007a1', '2031-02-06T09:00:00Z', '00000000-0000-4000-8000-0000000007a2') $$,
  '23514', null,
  'a staff member is removed once'
);
select throws_ok(
  $$ select staff_console.invite_staff_member(
       '00000000-0000-4000-8000-0000000007a2', '2031-02-06T10:00:00Z', 'Someone', 'someone@pgtap-invite.mercurius.test',
       'pgtap-hash-x4', '2031-02-13T10:00:00Z', 'Invited', 'Body') $$,
  '42501', null,
  'a removed staff member acts nowhere in the Staff Console'
);
select throws_ok(
  $$ select staff_console.remove_staff_member(
       '00000000-0000-4000-8000-0000000007a2', '2031-02-06T10:00:00Z', '00000000-0000-4000-8000-0000000007a1') $$,
  '42501', null,
  'so a removed staff member can''t remove whoever removed them'
);

select staff_console.remove_staff_member(
  '00000000-0000-4000-8000-0000000007a1', '2031-02-06T11:00:00Z', '00000000-0000-4000-8000-0000000007c1');
-- Make Sam the only staff member who can sign in, whatever other logins this
-- database holds; the fictional actor acts for the demo seed.
reset role;
update staff."user" set sign_in_disabled = true
where id <> '00000000-0000-4000-8000-0000000007a1' and not sign_in_disabled;
set local role hoa_staff;
select throws_ok(
  $$ select staff_console.remove_staff_member(
       '00000000-0000-4000-8000-0000000007a3', '2031-02-06T12:00:00Z', '00000000-0000-4000-8000-0000000007a1') $$,
  '23514', null,
  'the last staff member who can sign in is not removed'
);

------------------------------------------------------------------------------
-- Inviting a removed staff member again gives their login back
------------------------------------------------------------------------------

insert into invited_message
select message_id from staff_console.invite_staff_member(
  '00000000-0000-4000-8000-0000000007a1', '2031-02-07T09:00:00Z', 'Riley Returning', 'riley@pgtap-invite.mercurius.test',
  'pgtap-hash-r1', '2031-02-14T09:00:00Z', 'Invited', 'Body');
select is(
  (select restores from staff_console.staff_invitation where email = 'riley@pgtap-invite.mercurius.test'),
  true,
  'an invitation to a removed staff member''s address says it gives their login back'
);
select is(
  staff_console.accept_staff_invitation(
    '2031-02-08T09:00:00Z', 'pgtap-hash-r1', '00000000-0000-4000-8000-0000000007ff', 'riley-new-hash'),
  '00000000-0000-4000-8000-0000000007a2'::uuid,
  'accepting gives back the same login, not a new one'
);
select results_eq(
  $$ select name, two_factor_enabled, sign_in_disabled, removed_at, fictional
     from staff_console.staff_member where id = '00000000-0000-4000-8000-0000000007a2' $$,
  $$ values ('Riley Staff', false, false, null::timestamptz, false) $$,
  'the login keeps its name, can sign in again, and sets up a new authenticator'
);
select throws_ok(
  $$ select staff_console.invite_staff_member(
       '00000000-0000-4000-8000-0000000007a1', '2031-02-08T10:00:00Z', 'Riley', 'riley@pgtap-invite.mercurius.test',
       'pgtap-hash-x5', '2031-02-15T10:00:00Z', 'Invited', 'Body') $$,
  '23505', null,
  'once given back, the address has a staff login again'
);
select lives_ok(
  $$ select staff_console.record_email_delivery(
       (select message_id from invited_message),
       '2031-02-07T09:00:01Z', 'sent', 'memory') $$,
  'the Staff Console records the hand-over of a staff invitation'
);

reset role;

select is(
  (select count(*)::int from staff.session where user_id = '00000000-0000-4000-8000-0000000007a2'),
  0,
  'removing ended every session'
);
select results_eq(
  $$ select password from staff.account where user_id = '00000000-0000-4000-8000-0000000007a2' $$,
  $$ values ('riley-new-hash') $$,
  'the login given back has the new password only'
);
select is(
  (select count(*)::int from staff.two_factor where user_id = '00000000-0000-4000-8000-0000000007a2'),
  0,
  'and no authenticator'
);
select results_eq(
  $$ select change from staff.membership_change
     where staff_id = '00000000-0000-4000-8000-0000000007a2' order by sequence $$,
  $$ values ('removed'), ('restored') $$,
  'the removal and the login''s return are both kept'
);
select results_eq(
  $$ select command, actor_name from public.audit_log
     where occurred_at >= '2031-02-01' and occurred_at < '2031-03-01' and command like 'staff.%'
     order by occurred_at, id $$,
  $$ values
       ('staff.invite', 'Sam Staff'),
       ('staff.resend_invitation', 'Riley Staff'),
       ('staff.withdraw_invitation', 'Sam Staff'),
       ('staff.invite', 'Sam Staff'),
       ('staff.invite', 'Sam Staff'),
       ('staff.accept_invitation', 'Casey New'),
       ('staff.remove', 'Sam Staff'),
       ('staff.remove', 'Sam Staff'),
       ('staff.invite', 'Sam Staff'),
       ('staff.accept_invitation', 'Riley Staff') $$,
  'each step writes one audit entry, by whoever took it'
);
select is(
  (select count(*)::int from public.audit_log
   where occurred_at >= '2031-02-01' and occurred_at < '2031-03-01' and association_id is not null),
  0,
  'none of it belongs to an Association, so none is Mercurius activity'
);
select is(
  (select count(*)::int from public.email_message
   where kind = 'staff_invitation' and created_at >= '2031-02-01' and created_at < '2031-03-01' and association_id is null),
  5,
  'each invitation and new link keeps its e-mail''s copy, which belongs to no Association'
);

set local role hoa_staff;
select throws_ok(
  $$ select * from staff.invitation $$,
  '42501', null,
  'the Staff Console reads invitations only through its view, never their token hashes'
);
reset role;

set local role hoa_app;
select throws_ok(
  $$ select staff_console.remove_staff_member(
       '00000000-0000-4000-8000-0000000007a1', now(), '00000000-0000-4000-8000-0000000007a2') $$,
  '42501', null,
  'the Workspace role cannot remove staff'
);
reset role;

set local role hoa_staff_auth;
select throws_ok(
  $$ select staff_console.invite_staff_member(
       '00000000-0000-4000-8000-0000000007a1', now(), 'X', 'x@pgtap-invite.mercurius.test',
       'pgtap-hash-x6', now() + interval '7 days', 'Invited', 'Body') $$,
  '42501', null,
  'nor can the staff login role invite'
);
reset role;

select * from finish();
rollback;
