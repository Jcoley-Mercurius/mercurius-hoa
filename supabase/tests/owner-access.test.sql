-- Database boundaries for Owner Area access (D-057, D-059, D-060, D-062):
-- invitations and grants stay with their Association; a grant needs a recorded
-- request (the invitation accepted and the ownership statement ticked); each
-- person on the Roster has at most one login with access; only the banner's
-- acknowledgement can change; and nothing can be deleted.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(16);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000001a0', now(), 'pgtap-owner-a', false, 'Alpha HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000001b0', now(), 'pgtap-owner-b', false, 'Beta HOA', 'Lee', 'America/New_York');
insert into public.roster_owner (id, association_id, created_at, name, mailing_address) values
  ('00000000-0000-4000-8000-0000000001a1', '00000000-0000-4000-8000-0000000001a0', now(), 'Ada Owner', '1 Alpha Way'),
  ('00000000-0000-4000-8000-0000000001a2', '00000000-0000-4000-8000-0000000001a0', now(), 'Alpha Holdings LLC', 'PO Box 1'),
  ('00000000-0000-4000-8000-0000000001b1', '00000000-0000-4000-8000-0000000001b0', now(), 'Beta Owner', '1 Beta Way');
insert into public.roster_representative (id, association_id, owner_id, added_at, name, basis) values
  ('00000000-0000-4000-8000-0000000001a3', '00000000-0000-4000-8000-0000000001a0',
   '00000000-0000-4000-8000-0000000001a2', now(), 'Rory Rep', 'Managing member');
insert into public.owner_invitation (id, association_id, roster_owner_id, email, token_hash, invited_at, expires_at) values
  ('00000000-0000-4000-8000-0000000001b4', '00000000-0000-4000-8000-0000000001b0',
   '00000000-0000-4000-8000-0000000001b1', 'beta@pgtap.test', 'owner-hash-b', now(), now() + interval '7 days');
insert into people."user" (id, name, email) values
  ('00000000-0000-4000-8000-0000000001c1', 'Ada Owner', 'ada@pgtap.test'),
  ('00000000-0000-4000-8000-0000000001c2', 'Someone Else', 'else@pgtap.test');

grant usage on schema extensions to hoa_app;

------------------------------------------------------------------------------
-- As hoa_app, scoped to Alpha.
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000001a0', true);

-- ---- Invitations ----

select lives_ok(
  $$ insert into public.owner_invitation (id, association_id, roster_owner_id, email, token_hash, invited_at, expires_at)
     values ('00000000-0000-4000-8000-0000000001a4', '00000000-0000-4000-8000-0000000001a0',
             '00000000-0000-4000-8000-0000000001a1', 'ada@pgtap.test', 'owner-hash-a', now(), now() + interval '7 days');
     insert into public.owner_invitation (id, association_id, roster_representative_id, email, token_hash, invited_at, expires_at)
     values ('00000000-0000-4000-8000-0000000001a5', '00000000-0000-4000-8000-0000000001a0',
             '00000000-0000-4000-8000-0000000001a3', 'rory@pgtap.test', 'owner-hash-r', now(), now() + interval '7 days') $$,
  'a Manager''s transaction invites an owner and an entity''s representative'
);
select is_empty(
  $$ select 1 from public.owner_invitation where email = 'beta@pgtap.test' $$,
  'another Association''s invitations are not visible'
);
select throws_ok(
  $$ insert into public.owner_invitation (association_id, roster_owner_id, email, token_hash, invited_at, expires_at)
     values ('00000000-0000-4000-8000-0000000001b0', '00000000-0000-4000-8000-0000000001b1', 'x@pgtap.test',
             'owner-hash-x', now(), now() + interval '7 days') $$,
  '42501', null,
  'an invitation cannot be made in another Association'
);
select throws_ok(
  $$ insert into public.owner_invitation (association_id, roster_owner_id, email, token_hash, invited_at, expires_at)
     values ('00000000-0000-4000-8000-0000000001a0', '00000000-0000-4000-8000-0000000001b1', 'x@pgtap.test',
             'owner-hash-y', now(), now() + interval '7 days') $$,
  '23503', null,
  'an invitation is for someone on its own Association''s Roster'
);
select throws_ok(
  $$ insert into public.owner_invitation (
       association_id, roster_owner_id, roster_representative_id, email, token_hash, invited_at, expires_at)
     values ('00000000-0000-4000-8000-0000000001a0', '00000000-0000-4000-8000-0000000001a1',
             '00000000-0000-4000-8000-0000000001a3', 'x@pgtap.test', 'owner-hash-z', now(), now() + interval '7 days') $$,
  '23514', null,
  'an invitation is for one person on the Roster'
);
select throws_ok(
  $$ insert into public.owner_invitation (association_id, roster_owner_id, email, token_hash, invited_at, expires_at)
     values ('00000000-0000-4000-8000-0000000001a0', '00000000-0000-4000-8000-0000000001a1', 'Ada@PGTAP.test',
             'owner-hash-u', now(), now() + interval '7 days') $$,
  '23514', null,
  'an invitation''s address is kept in lower case'
);

-- ---- Access needs a recorded request (D-057) ----

select throws_ok(
  $$ insert into public.owner_access (association_id, person_id, roster_owner_id, granted_at, ownership_statement)
     values ('00000000-0000-4000-8000-0000000001a0', '00000000-0000-4000-8000-0000000001c1',
             '00000000-0000-4000-8000-0000000001a1', now(), 'I own Parcel 1 and request access.') $$,
  '23514', null,
  'access without an accepted invitation is refused'
);
select throws_ok(
  $$ insert into public.owner_access (association_id, person_id, roster_owner_id, granted_at, invitation_id)
     values ('00000000-0000-4000-8000-0000000001a0', '00000000-0000-4000-8000-0000000001c1',
             '00000000-0000-4000-8000-0000000001a1', now(), '00000000-0000-4000-8000-0000000001a4') $$,
  '23514', null,
  'access without the ownership statement is refused'
);
select throws_ok(
  $$ insert into public.owner_access (
       association_id, person_id, roster_owner_id, granted_at, invitation_id, ownership_statement)
     values ('00000000-0000-4000-8000-0000000001a0', '00000000-0000-4000-8000-0000000001c1',
             '00000000-0000-4000-8000-0000000001a1', now(), '00000000-0000-4000-8000-0000000001b4',
             'I own Parcel 1 and request access.') $$,
  '23503', null,
  'access cannot rest on another Association''s invitation'
);
select lives_ok(
  $$ insert into public.owner_access (
       id, association_id, person_id, roster_owner_id, granted_at, invitation_id, ownership_statement)
     values ('00000000-0000-4000-8000-0000000001a6', '00000000-0000-4000-8000-0000000001a0',
             '00000000-0000-4000-8000-0000000001c1', '00000000-0000-4000-8000-0000000001a1', now(),
             '00000000-0000-4000-8000-0000000001a4', 'I own Parcel 1 and request access.') $$,
  'access with the accepted invitation and the ticked statement is recorded'
);

-- ---- One login per person on the Roster (D-059) ----

select throws_ok(
  $$ insert into public.owner_access (
       association_id, person_id, roster_owner_id, granted_at, invitation_id, ownership_statement)
     values ('00000000-0000-4000-8000-0000000001a0', '00000000-0000-4000-8000-0000000001c2',
             '00000000-0000-4000-8000-0000000001a1', now(), '00000000-0000-4000-8000-0000000001a5',
             'I own Parcel 1 and request access.') $$,
  '23505', null,
  'a second login for the same owner is refused'
);

-- ---- Only the banner's acknowledgement changes (D-062) ----

select lives_ok(
  $$ update public.owner_access set banner_acknowledged_at = now() + interval '1 minute'
     where id = '00000000-0000-4000-8000-0000000001a6' $$,
  'the banner''s acknowledgement is recorded'
);
select throws_ok(
  $$ update public.owner_access set ownership_statement = 'Something else'
     where id = '00000000-0000-4000-8000-0000000001a6' $$,
  '42501', null,
  'the recorded statement cannot be changed'
);
select throws_ok(
  $$ update public.owner_invitation set email = 'other@pgtap.test'
     where id = '00000000-0000-4000-8000-0000000001a4' $$,
  '42501', null,
  'an invitation cannot be changed'
);

-- ---- Nothing is deleted (D-060, D-122) ----

select throws_ok(
  $$ delete from public.owner_access $$,
  '42501', null,
  'a grant cannot be deleted'
);
select throws_ok(
  $$ delete from public.owner_invitation $$,
  '42501', null,
  'an invitation cannot be deleted'
);

select * from finish();
rollback;
