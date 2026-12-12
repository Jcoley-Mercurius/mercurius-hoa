-- Demo resets (D-122, D-150, D-157): a reset archives the old demo and moves its
-- subdomain, former subdomains, own domain and real Managers to a fresh one, in
-- one transaction with its audit entries. Only a Manager of the demo, through
-- the app role, or Mercurius Staff, through the Staff Console's role, can reset
-- it, and never a real Association. An archived demo is read-only, serves
-- nothing and is in no Manager's Workspace.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(42);

-- The Old demo, with a former subdomain and its own domain; two fresh seeds; a
-- seed that never finished; and a Real Association.
insert into public.association (id, created_at, subdomain, demo, legal_name, display_name, county, time_zone) values
  ('00000000-0000-4000-8000-00000000de01', now(), 'pgtap-reset-demo', true, 'Old Demo HOA, Inc.', 'Heron Reach', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-00000000de02', now(), 'pgtap-reset-tmp', true, 'Fresh Demo HOA, Inc.', 'Heron Reach', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-00000000de03', now(), 'pgtap-reset-tmp2', true, 'Fresher Demo HOA, Inc.', 'Heron Reach', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-00000000de05', now(), 'pgtap-reset-tmp3', true, 'Unfinished Demo HOA, Inc.', null, 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-00000000de04', now(), 'pgtap-reset-real', false, 'Real HOA, Inc.', 'Real', 'Lee', 'America/New_York');
insert into public.former_subdomain (subdomain, association_id, retired_at) values
  ('pgtap-reset-was', '00000000-0000-4000-8000-00000000de01', now() - interval '1 day');
insert into public.own_domain_event (association_id, domain, change, occurred_at, dns_records, other_form, other_form_dns_records) values
  ('00000000-0000-4000-8000-00000000de01', 'pgtap-reset.example', 'connected', now() - interval '2 days', '[]'::jsonb,
   'www.pgtap-reset.example', '[{"type": "CNAME", "name": "www.pgtap-reset.example", "value": "cname.vercel-dns.com"}]'::jsonb);
insert into public.own_domain_event (association_id, domain, change, occurred_at) values
  ('00000000-0000-4000-8000-00000000de01', 'pgtap-reset.example', 'configured', now() - interval '2 days');
-- Pia presents the demo; Dana is its fictional Manager, in every copy; Quinn
-- manages the real one; Olli manages nothing.
insert into people."user" (id, name, email, two_factor_enabled, sign_in_disabled) values
  ('00000000-0000-4000-8000-00000000de11', 'Pia Presenter', 'pia@pgtap-reset.test', true, false),
  ('00000000-0000-4000-8000-00000000de12', 'Dana Whitfield', 'dana@pgtap-reset.example.com', false, true),
  ('00000000-0000-4000-8000-00000000de13', 'Quinn Manager', 'quinn@pgtap-reset.test', true, false),
  ('00000000-0000-4000-8000-00000000de14', 'Olli Outsider', 'olli@pgtap-reset.test', true, false);
insert into public.manager_role (id, association_id, person_id, granted_at) values
  ('00000000-0000-4000-8000-00000000de31', '00000000-0000-4000-8000-00000000de01', '00000000-0000-4000-8000-00000000de11', now() - interval '3 days'),
  ('00000000-0000-4000-8000-00000000de32', '00000000-0000-4000-8000-00000000de01', '00000000-0000-4000-8000-00000000de12', now() - interval '3 days'),
  ('00000000-0000-4000-8000-00000000de33', '00000000-0000-4000-8000-00000000de02', '00000000-0000-4000-8000-00000000de12', now()),
  ('00000000-0000-4000-8000-00000000de34', '00000000-0000-4000-8000-00000000de03', '00000000-0000-4000-8000-00000000de12', now()),
  ('00000000-0000-4000-8000-00000000de35', '00000000-0000-4000-8000-00000000de05', '00000000-0000-4000-8000-00000000de12', now()),
  ('00000000-0000-4000-8000-00000000de36', '00000000-0000-4000-8000-00000000de04', '00000000-0000-4000-8000-00000000de13', now() - interval '3 days');
insert into staff."user" (id, name, email, two_factor_enabled) values
  ('00000000-0000-4000-8000-00000000de21', 'Sam Staff', 'sam@pgtap-reset.test', true);

grant usage on schema extensions to hoa_staff, hoa_app;

------------------------------------------------------------------------------
-- Who may reset
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-00000000de01', true);

select throws_ok(
  $$ select public.reset_demo('00000000-0000-4000-8000-00000000de14', now(), '00000000-0000-4000-8000-00000000de02') $$,
  '42501', null,
  'someone who doesn''t manage the demo can''t reset it'
);
select throws_ok(
  $$ select public.reset_demo('00000000-0000-4000-8000-00000000de12', now(), '00000000-0000-4000-8000-00000000de02') $$,
  '42501', null,
  'the fictional Manager, who can''t sign in, can''t reset it'
);
select throws_ok(
  $$ select public.reset_demo('00000000-0000-4000-8000-00000000de11', now(), '00000000-0000-4000-8000-00000000de04') $$,
  '23514', null,
  'a real Association is never the fresh copy'
);
select throws_ok(
  $$ select public.complete_demo_reset(now(), '00000000-0000-4000-8000-00000000de01', '00000000-0000-4000-8000-00000000de02',
       'manager', '00000000-0000-4000-8000-00000000de14', 'Olli Outsider') $$,
  '42501', null,
  'the app role can''t skip the check of who is acting'
);
select throws_ok(
  $$ insert into public.demo_archive (association_id, archived_at, subdomain, actor_kind, actor_id, actor_name)
     values ('00000000-0000-4000-8000-00000000de01', now(), 'pgtap-reset-demo', 'manager', gen_random_uuid(), 'Someone') $$,
  '42501', null,
  'the app role can''t archive a demo by hand'
);

select set_config('app.association_id', '00000000-0000-4000-8000-00000000de04', true);
select throws_ok(
  $$ select public.reset_demo('00000000-0000-4000-8000-00000000de13', now(), '00000000-0000-4000-8000-00000000de02') $$,
  '23514', null,
  'a real Association can''t be reset, even by its Manager'
);

------------------------------------------------------------------------------
-- A Manager resets the demo
------------------------------------------------------------------------------

select set_config('app.association_id', '00000000-0000-4000-8000-00000000de01', true);
select lives_ok(
  $$ select public.reset_demo('00000000-0000-4000-8000-00000000de11', now(), '00000000-0000-4000-8000-00000000de02') $$,
  'Pia resets the demo she manages'
);

select is(
  public.association_id_for_subdomain('pgtap-reset-demo'),
  '00000000-0000-4000-8000-00000000de02'::uuid,
  'the fresh copy serves the demo''s subdomain'
);
select results_eq(
  $$ select association_id, matched, read_only from public.site_address('pgtap-reset-demo', null) $$,
  $$ values ('00000000-0000-4000-8000-00000000de02'::uuid, 'subdomain'::text, false) $$,
  'the address router sends the subdomain to the fresh copy'
);
select results_eq(
  $$ select association_id, matched from public.site_address('pgtap-reset-was', null) $$,
  $$ values ('00000000-0000-4000-8000-00000000de02'::uuid, 'former_subdomain'::text) $$,
  'a former subdomain redirects to the fresh copy'
);
select results_eq(
  $$ select association_id, own_domain_configured from public.site_address(null, 'pgtap-reset.example') $$,
  $$ values ('00000000-0000-4000-8000-00000000de02'::uuid, true) $$,
  'the own domain serves the fresh copy, still configured'
);
select results_eq(
  $$ select read_only from public.site_address('archived-0000000000004000800000000000de01', null) $$,
  $$ values (true) $$,
  'the archived demo''s new subdomain serves nothing'
);
select is(public.subdomain_in_use('pgtap-reset-tmp'), false, 'the temporary subdomain is let go');
select ok(public.association_read_only('00000000-0000-4000-8000-00000000de01'), 'the archived demo is read-only');
select ok(not public.association_read_only('00000000-0000-4000-8000-00000000de02'), 'the fresh copy is not');
select results_eq(
  $$ select id from public.managed_associations('00000000-0000-4000-8000-00000000de11') $$,
  $$ values ('00000000-0000-4000-8000-00000000de02'::uuid) $$,
  'Pia''s login now manages the fresh copy, and not the archived one'
);

-- The archived demo's records can be read but not changed.
select results_eq(
  $$ select display_name from public.association $$,
  $$ values ('Heron Reach'::text) $$,
  'the archived demo can still be read in its scope'
);
select throws_ok(
  $$ insert into public.association_budget (association_id, fiscal_year, amount_cents, recorded_at)
     values ('00000000-0000-4000-8000-00000000de01', 2027, 100, now()) $$,
  '42501', null,
  'a new record in the archived demo is refused'
);
select results_eq(
  $$ select replaced_by, subdomain, actor_kind, actor_name from public.demo_archive $$,
  $$ values ('00000000-0000-4000-8000-00000000de02'::uuid, 'pgtap-reset-demo'::text, 'manager'::text, 'Pia Presenter'::text) $$,
  'the app reads the archive in scope'
);
select throws_ok(
  $$ select public.reset_demo('00000000-0000-4000-8000-00000000de11', now(), '00000000-0000-4000-8000-00000000de03') $$,
  '42501', null,
  'Pia no longer manages the archived demo, so can''t reset it again'
);
reset role;

select results_eq(
  $$ select r.person_id, r.moved_from, r.invitation_id from public.manager_role r
     where r.association_id = '00000000-0000-4000-8000-00000000de02'
       and not exists (select 1 from public.manager_removal m where m.manager_role_id = r.id)
     order by r.person_id $$,
  $$ values
       ('00000000-0000-4000-8000-00000000de11'::uuid, '00000000-0000-4000-8000-00000000de31'::uuid, null::uuid),
       ('00000000-0000-4000-8000-00000000de12'::uuid, null::uuid, null::uuid) $$,
  'the fresh copy has its own fictional Manager, and Pia''s role moved from the archived demo'
);
select results_eq(
  $$ select person_id from public.current_manager_role where association_id = '00000000-0000-4000-8000-00000000de01' $$,
  $$ values ('00000000-0000-4000-8000-00000000de12'::uuid) $$,
  'only the fictional Manager stays on the archived demo'
);
select is(
  (select count(*)::int from public.manager_role where association_id = '00000000-0000-4000-8000-00000000de01'),
  2,
  'Pia''s old role is removed, not deleted'
);
select results_eq(
  $$ select association_id, actor_kind, actor_name, detail->>'subdomain', detail->'managers'->0->>'name'
     from public.audit_log
     where command = 'association.reset_demo'
       and association_id in ('00000000-0000-4000-8000-00000000de01', '00000000-0000-4000-8000-00000000de02')
     order by association_id $$,
  $$ values
       ('00000000-0000-4000-8000-00000000de01'::uuid, 'manager'::text, 'Pia Presenter'::text, 'pgtap-reset-demo'::text, 'Pia Presenter'::text),
       ('00000000-0000-4000-8000-00000000de02'::uuid, 'manager'::text, 'Pia Presenter'::text, 'pgtap-reset-demo'::text, 'Pia Presenter'::text) $$,
  'the reset is logged as Pia''s action on both copies'
);
select results_eq(
  $$ select association_id, change::text from public.own_domain_event where domain = 'pgtap-reset.example' order by sequence $$,
  $$ values
       ('00000000-0000-4000-8000-00000000de01'::uuid, 'connected'::text),
       ('00000000-0000-4000-8000-00000000de01'::uuid, 'configured'::text),
       ('00000000-0000-4000-8000-00000000de01'::uuid, 'released'::text),
       ('00000000-0000-4000-8000-00000000de02'::uuid, 'connected'::text),
       ('00000000-0000-4000-8000-00000000de02'::uuid, 'configured'::text) $$,
  'the own domain moves as events, and nothing is deleted'
);
select results_eq(
  $$ select own_domain_other_form, own_domain_other_form_dns_records->0->>'name', own_domain_other_form_refusal
     from staff_console.association_setup where id = '00000000-0000-4000-8000-00000000de02' $$,
  $$ values ('www.pgtap-reset.example'::text, 'www.pgtap-reset.example'::text, null::text) $$,
  'the own domain''s other form moves with it (D-240)'
);

------------------------------------------------------------------------------
-- Mercurius Staff reset it again
------------------------------------------------------------------------------

set local role hoa_staff;

select throws_ok(
  $$ select staff_console.reset_demo('00000000-0000-4000-8000-00000000de21', now(),
       '00000000-0000-4000-8000-00000000de01', '00000000-0000-4000-8000-00000000de03') $$,
  '23514', null,
  'an archived demo can''t be reset'
);
select throws_ok(
  $$ select staff_console.reset_demo('00000000-0000-4000-8000-00000000de21', now(),
       '00000000-0000-4000-8000-00000000de04', '00000000-0000-4000-8000-00000000de03') $$,
  '23514', null,
  'staff can''t reset a real Association'
);
select throws_ok(
  $$ select staff_console.reset_demo('00000000-0000-4000-8000-00000000de14', now(),
       '00000000-0000-4000-8000-00000000de02', '00000000-0000-4000-8000-00000000de03') $$,
  '42501', null,
  'only a staff member resets from the Staff Console'
);
-- Its own domain has stopped working by the time of the next reset (D-239).
select is(
  (select staff_console.record_own_domain_check('00000000-0000-4000-8000-00000000de21', now(),
     '00000000-0000-4000-8000-00000000de02', 'pgtap-reset.example', false)),
  'unconfigured'::public.own_domain_change,
  'a check finds the fresh copy''s own domain stopped working'
);
select lives_ok(
  $$ select staff_console.reset_demo('00000000-0000-4000-8000-00000000de21', now(),
       '00000000-0000-4000-8000-00000000de02', '00000000-0000-4000-8000-00000000de03') $$,
  'staff reset the fresh copy in turn'
);
select results_eq(
  $$ select id, subdomain = 'pgtap-reset-demo', archived_at is not null, replaced_by, archived_by_kind, archived_by_name, replaces
     from staff_console.association_setup
     where id in ('00000000-0000-4000-8000-00000000de02', '00000000-0000-4000-8000-00000000de03') order by id $$,
  $$ values
       ('00000000-0000-4000-8000-00000000de02'::uuid, false, true, '00000000-0000-4000-8000-00000000de03'::uuid,
        'staff'::text, 'Sam Staff'::text, '00000000-0000-4000-8000-00000000de01'::uuid),
       ('00000000-0000-4000-8000-00000000de03'::uuid, true, false, null::uuid, null::text, null::text,
        '00000000-0000-4000-8000-00000000de02'::uuid) $$,
  'staff see which copy is archived, who reset it, and what replaced it'
);
select results_eq(
  $$ select own_domain, own_domain_configured from staff_console.association_setup
     where id = '00000000-0000-4000-8000-00000000de03' $$,
  $$ values ('pgtap-reset.example'::text, false) $$,
  'an own domain that stopped working moves to the fresh copy unconfigured'
);
select results_eq(
  $$ select person_id from staff_console.association_manager
     where association_id = '00000000-0000-4000-8000-00000000de03' order by person_id $$,
  $$ values ('00000000-0000-4000-8000-00000000de11'::uuid), ('00000000-0000-4000-8000-00000000de12'::uuid) $$,
  'Pia moved again'
);
select throws_ok(
  $$ select * from public.demo_archive $$,
  '42501', null,
  'staff read the archive only through their view'
);
reset role;

select results_eq(
  $$ select actor_kind, actor_name from public.audit_log
     where command = 'association.reset_demo' and association_id = '00000000-0000-4000-8000-00000000de03' $$,
  $$ values ('staff'::text, 'Sam Staff'::text) $$,
  'a staff reset is Mercurius activity on the fresh copy'
);

------------------------------------------------------------------------------
-- A seed that never finished
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-00000000de03', true);
select throws_ok(
  $$ select public.archive_unfinished_demo(now(), '00000000-0000-4000-8000-00000000de03',
       'manager', '00000000-0000-4000-8000-00000000de14', 'Olli Outsider') $$,
  '23514', null,
  'a demo with a real Manager can''t be archived as unfinished'
);
select throws_ok(
  $$ select public.archive_unfinished_demo(now(), '00000000-0000-4000-8000-00000000de04',
       'manager', '00000000-0000-4000-8000-00000000de13', 'Quinn Manager') $$,
  '23514', null,
  'nor can a real Association'
);
select set_config('app.association_id', '00000000-0000-4000-8000-00000000de05', true);
select lives_ok(
  $$ select public.archive_unfinished_demo(now(), '00000000-0000-4000-8000-00000000de05',
       'staff', '00000000-0000-4000-8000-00000000de21', 'Sam Staff') $$,
  'a seed nobody real manages is archived as unfinished'
);
select ok(public.association_read_only('00000000-0000-4000-8000-00000000de05'), 'it is read-only');
select is(public.subdomain_in_use('pgtap-reset-tmp3'), false, 'and gives up its subdomain');
reset role;

select results_eq(
  $$ select replaced_by, subdomain from public.demo_archive where association_id = '00000000-0000-4000-8000-00000000de05' $$,
  $$ values (null::uuid, 'pgtap-reset-tmp3'::text) $$,
  'it replaced nothing'
);

select * from finish();
rollback;
