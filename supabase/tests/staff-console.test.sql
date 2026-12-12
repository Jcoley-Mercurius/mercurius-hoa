-- ADR-0001 as a database role (D-063, D-114, D-121, D-126): the Staff Console role
-- holds nothing on any Association table, reads only the setup-fact views, and
-- writes only through its functions, each writing its Mercurius activity entry in
-- the same transaction. A staff identity can never hold a Manager role or Owner
-- Area access.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(44);

-- Alpha is live with one Manager; Beta has never launched.
insert into public.association (id, created_at, subdomain, demo, legal_name, display_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000005a1', now(), 'pgtap-staff-a', false, 'Alpha Homeowners'' Association, Inc.', 'Alpha', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000005b1', now(), 'pgtap-staff-b', true, 'Beta Homeowners'' Association, Inc.', null, 'Collier', 'America/New_York');
insert into public.association_budget (association_id, fiscal_year, amount_cents, recorded_at) values
  ('00000000-0000-4000-8000-0000000005a1', 2026, 41200000, now());
insert into public.site_status_event (association_id, change, occurred_at, authorising_director, previous_website) values
  ('00000000-0000-4000-8000-0000000005a1', 'launched', now(), 'A Director', 'none');
insert into people."user" (id, name, email) values
  ('00000000-0000-4000-8000-0000000005c1', 'Casey Manager', 'casey@pgtap-staff.test');
insert into public.manager_role (association_id, person_id, granted_at) values
  ('00000000-0000-4000-8000-0000000005a1', '00000000-0000-4000-8000-0000000005c1', now());

-- Two staff members, one with a second factor and a session, and a fictional actor.
insert into staff."user" (id, name, email, two_factor_enabled) values
  ('00000000-0000-4000-8000-0000000005e1', 'Sam Staff', 'sam@mercurius.test', true),
  ('00000000-0000-4000-8000-0000000005e2', 'Riley Staff', 'riley@mercurius.test', true);
insert into staff.two_factor (secret, backup_codes, user_id) values
  ('secret', 'codes', '00000000-0000-4000-8000-0000000005e2');
insert into staff.session (expires_at, token, user_id) values
  (now() + interval '1 day', 'riley-token', '00000000-0000-4000-8000-0000000005e2');
select staff.create_fictional_member('00000000-0000-4000-8000-0000000005e3', 'Morgan Fictional', 'morgan@example.com', now());

grant usage on schema extensions to hoa_staff, hoa_staff_auth, hoa_app;

------------------------------------------------------------------------------
-- hoa_staff holds no privilege on any table.
------------------------------------------------------------------------------

select is(
  (select array_agg(n.nspname || '.' || c.relname order by n.nspname, c.relname)
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname in ('public', 'people', 'staff') and c.relkind in ('r', 'p', 'v', 'm')
       and (has_table_privilege('hoa_staff', c.oid, 'SELECT')
         or has_table_privilege('hoa_staff', c.oid, 'INSERT')
         or has_table_privilege('hoa_staff', c.oid, 'UPDATE')
         or has_table_privilege('hoa_staff', c.oid, 'DELETE')
         or has_table_privilege('hoa_staff', c.oid, 'TRUNCATE'))),
  array['staff.attempt'],
  'the Staff Console role holds nothing on any table but its own sign-in attempts'
);
select is(
  (select array_agg(p.proname::text order by p.proname::text)
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'people', 'staff') and p.prosecdef
       and has_function_privilege('hoa_staff', p.oid, 'EXECUTE')),
  null,
  'the Staff Console role can run no definer function outside its own schema'
);

set local role hoa_staff;

select throws_ok($$ select 1 from public.association $$, '42501', null,
  'staff cannot read the Association table');
select throws_ok($$ select amount_cents from public.association_budget $$, '42501', null,
  'staff cannot read the budget');
select throws_ok($$ select 1 from public.roster_owner $$, '42501', null,
  'staff cannot read the Roster''s owners');
select throws_ok($$ select 1 from public.roster_parcel $$, '42501', null,
  'staff cannot read the Roster''s parcels');
select throws_ok($$ select 1 from public.owner_access $$, '42501', null,
  'staff cannot read Owner Area access');
select throws_ok($$ select 1 from public.association_document $$, '42501', null,
  'staff cannot read the Owner Area''s documents');
select throws_ok($$ select 1 from public.bid_version $$, '42501', null,
  'staff cannot read Bids');
select throws_ok($$ select 1 from public.candidate $$, '42501', null,
  'staff cannot read Candidates');
select throws_ok($$ select 1 from public.selection $$, '42501', null,
  'staff cannot read Selections');
select throws_ok($$ select 1 from public.audit_log $$, '42501', null,
  'staff cannot read the audit log directly');
select throws_ok($$ select 1 from public.manager_role $$, '42501', null,
  'staff cannot read Manager roles directly');
select throws_ok($$ select 1 from people."user" $$, '42501', null,
  'staff cannot read People logins');
select throws_ok($$ select secret from staff.two_factor $$, '42501', null,
  'staff cannot read second factors');
select throws_ok(
  $$ insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone)
     values (gen_random_uuid(), now(), 'pgtap-staff-direct', false, 'Direct', 'Lee', 'America/New_York') $$,
  '42501', null,
  'staff cannot create an Association except through its function'
);
select throws_ok($$ update public.association set demo = false $$, '42501', null,
  'staff cannot change an Association directly');
select throws_ok(
  $$ insert into public.audit_log (occurred_at, actor_kind, actor_id, actor_name, command)
     values (now(), 'staff', gen_random_uuid(), 'Sam Staff', 'forged') $$,
  '42501', null,
  'staff cannot write Mercurius activity except through its functions'
);
select throws_ok(
  $$ select people.create_login(gen_random_uuid(), 'X', 'x@pgtap-staff.test', 'L', 'hash', now()) $$,
  '42501', null,
  'staff cannot make a People login'
);
select throws_ok(
  $$ select staff.create_login(gen_random_uuid(), 'X', 'x@mercurius.test', 'hash', now()) $$,
  '42501', null,
  'staff cannot make a staff login from the Staff Console'
);

------------------------------------------------------------------------------
-- What staff read: setup facts only.
------------------------------------------------------------------------------

select results_eq(
  $$ select legal_name, display_name, county, subdomain, demo, site_status
     from staff_console.association_setup where subdomain like 'pgtap-staff-%' order by subdomain $$,
  $$ values ('Alpha Homeowners'' Association, Inc.', 'Alpha', 'Lee', 'pgtap-staff-a', false, 'live'),
            ('Beta Homeowners'' Association, Inc.', null, 'Collier', 'pgtap-staff-b', true, 'not_launched') $$,
  'staff read each Association''s names, county, address, demo flag and live status'
);
select results_eq(
  $$ select name, email from staff_console.association_manager
     where association_id = '00000000-0000-4000-8000-0000000005a1' $$,
  $$ values ('Casey Manager', 'casey@pgtap-staff.test') $$,
  'staff read each Association''s Managers'
);
reset role;
select columns_are('staff_console', 'association_setup',
  array['id', 'created_at', 'legal_name', 'display_name', 'county', 'subdomain', 'demo', 'site_status',
    -- Its addresses and its leaving (ticket 31).
    'own_domain', 'own_domain_configured', 'own_domain_dns_records', 'own_domain_connected_at',
    'left_at', 'left_authorising_director', 'left_written_instruction',
    -- The Management Firm's name and telephone, already public on the homepage,
    -- for the phone check before a Manager's second factor is reset (ticket 32).
    'firm_name', 'firm_phone',
    -- Whether a demo is archived by a reset, by whom, and which copy replaced
    -- which (ticket 46).
    'archived_at', 'archived_from_subdomain', 'replaced_by', 'archived_by_kind', 'archived_by_name', 'replaces',
    -- When its own domain stopped working, if it has (ticket 112).
    'own_domain_unconfigured_at',
    -- Its own domain's other form, added or refused (ticket 113).
    'own_domain_other_form', 'own_domain_other_form_dns_records', 'own_domain_other_form_refusal',
    -- The governing chapter staff chose at setup (ticket 149, D-258).
    'governing_chapter'],
  'the setup view shows no budget, and no record or homepage field but the firm''s public contact');
select columns_are('staff_console', 'association_manager',
  array['association_id', 'person_id', 'name', 'email', 'granted_at',
    -- Whether there is an authenticator to reset (ticket 32).
    'two_factor_enabled',
    -- Whether they can sign in, so a fictional demo Manager doesn't count (ticket 115).
    'can_sign_in'],
  'the Managers view shows names and addresses, never a CAM licence number');
set local role hoa_staff;

------------------------------------------------------------------------------
-- What staff write: through functions, each with its Mercurius activity.
------------------------------------------------------------------------------

select lives_ok(
  $$ select staff_console.create_association(
       '00000000-0000-4000-8000-0000000005e1', now(), '00000000-0000-4000-8000-0000000005f1',
       'Gamma Homeowners'' Association, Inc.', 'Lee', 'America/New_York', 'pgtap-staff-g', false, '720') $$,
  'staff create an Association through its function'
);
select results_eq(
  $$ select has_login, already_manager, fictional_person
     from staff_console.manager_invitation_facts('00000000-0000-4000-8000-0000000005f1', 'CASEY@pgtap-staff.test') $$,
  $$ values (true, false, false) $$,
  'staff learn what an invitation e-mail needs to say'
);
select isnt(
  (select invitation_id from staff_console.invite_manager(
     '00000000-0000-4000-8000-0000000005e1', now(), '00000000-0000-4000-8000-0000000005f1',
     'Casey@pgtap-staff.test', 'pgtap-staff-hash', now() + interval '7 days',
     'You''re invited', 'Open [one-time link, left out of this copy]', false)),
  null,
  'staff invite the first Manager through its function'
);
select throws_ok(
  $$ select staff_console.invite_manager(
       '00000000-0000-4000-8000-0000000005e1', now(), '00000000-0000-4000-8000-0000000005a1',
       'casey@pgtap-staff.test', 'pgtap-staff-hash-2', now() + interval '7 days', 'S', 'B', false) $$,
  '23505', null,
  'staff cannot invite someone who is already a Manager'
);
select throws_ok(
  $$ select staff_console.create_association(
       '00000000-0000-4000-8000-0000000005c1', now(), gen_random_uuid(),
       'Delta', 'Lee', 'America/New_York', 'pgtap-staff-d', false, '720') $$,
  '42501', null,
  'only a staff member can act through the functions'
);
select throws_ok(
  $$ select staff_console.reset_staff_second_factor(
       '00000000-0000-4000-8000-0000000005e1', now(), '00000000-0000-4000-8000-0000000005e1') $$,
  '42501', null,
  'nobody resets their own second factor'
);
select lives_ok(
  $$ select staff_console.reset_staff_second_factor(
       '00000000-0000-4000-8000-0000000005e1', now(), '00000000-0000-4000-8000-0000000005e2') $$,
  'another staff member resets a second factor'
);
select results_eq(
  $$ select two_factor_enabled from staff_console.staff_member where id = '00000000-0000-4000-8000-0000000005e2' $$,
  $$ values (false) $$,
  'the reset staff member enrols again at their next sign-in'
);

reset role;

select results_eq(
  $$ select command, actor_kind, actor_name from public.audit_log
     where association_id = '00000000-0000-4000-8000-0000000005f1' order by id $$,
  $$ values ('association.create', 'staff', 'Sam Staff'), ('manager.invite', 'staff', 'Sam Staff') $$,
  'each staff write left its Mercurius activity entry'
);
select results_eq(
  $$ select email, kind from public.manager_invitation i
     join public.email_message m on m.association_id = i.association_id
     where i.association_id = '00000000-0000-4000-8000-0000000005f1' $$,
  $$ values ('casey@pgtap-staff.test', 'manager_invitation') $$,
  'the invitation and its e-mail copy were written with it'
);
select is(
  (select count(*)::int from staff.two_factor where user_id = '00000000-0000-4000-8000-0000000005e2')
    + (select count(*)::int from staff.session where user_id = '00000000-0000-4000-8000-0000000005e2'),
  0,
  'the reset removed the authenticator and ended every session'
);
select results_eq(
  $$ select command, detail ->> 'name' from public.audit_log
     where command = 'staff.reset_second_factor'
       and detail ->> 'staffMemberId' = '00000000-0000-4000-8000-0000000005e2' $$,
  $$ values ('staff.reset_second_factor', 'Riley Staff') $$,
  'the reset is logged'
);

------------------------------------------------------------------------------
-- A staff identity is never a People login.
------------------------------------------------------------------------------

select throws_ok(
  $$ insert into public.manager_role (association_id, person_id, granted_at)
     values ('00000000-0000-4000-8000-0000000005a1', '00000000-0000-4000-8000-0000000005e1', now()) $$,
  '23503', null,
  'a staff identity cannot be given a Manager role'
);
select fk_ok('public', 'owner_access', 'person_id', 'people', 'user', 'id',
  'Owner Area access names a People login, never a staff identity');
select results_eq(
  $$ select sign_in_disabled from staff."user" where id = '00000000-0000-4000-8000-0000000005e3' $$,
  $$ values (true) $$,
  'a fictional staff actor can never sign in'
);

------------------------------------------------------------------------------
-- The other roles stay out.
------------------------------------------------------------------------------

set local role hoa_staff_auth;
select throws_ok($$ select 1 from public.association $$, '42501', null,
  'the staff login role cannot read Associations');
select throws_ok($$ select 1 from people."user" $$, '42501', null,
  'the staff login role cannot read People logins');
select throws_ok($$ select 1 from staff_console.association_setup $$, '42501', null,
  'the staff login role cannot read the Staff Console''s views');
reset role;

set local role hoa_app;
select throws_ok($$ select email from staff."user" $$, '42501', null,
  'the Workspace role cannot read staff logins');
select throws_ok($$ select 1 from staff_console.association_setup $$, '42501', null,
  'the Workspace role cannot read the Staff Console''s views');
reset role;

select * from finish();
rollback;
