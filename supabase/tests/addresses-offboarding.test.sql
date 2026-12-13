-- Subdomains, own domains and leaving (D-065, D-071, D-073, D-119, D-121): staff
-- change addresses only through their functions, each logged; a former subdomain
-- is never anyone else's; and once an Association has left, the app role can
-- change none of its records.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(66);

insert into public.association (id, created_at, subdomain, demo, legal_name, display_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000006a1', now(), 'pgtap-addr-a', false, 'Alpha Homeowners'' Association, Inc.', 'Alpha', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000006b1', now(), 'pgtap-addr-b', false, 'Beta Homeowners'' Association, Inc.', 'Beta', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000006c1', now(), 'pgtap-addr-c', false, 'Gamma Homeowners'' Association, Inc.', 'Gamma', 'Lee', 'America/New_York');
insert into public.site_status_event (association_id, change, occurred_at, authorising_director, previous_website) values
  ('00000000-0000-4000-8000-0000000006a1', 'launched', now() - interval '1 day', 'A Director', 'none');
insert into staff."user" (id, name, email, two_factor_enabled) values
  ('00000000-0000-4000-8000-0000000006e1', 'Sam Staff', 'sam@pgtap-addr.test', true);

grant usage on schema extensions to hoa_staff, hoa_app;

------------------------------------------------------------------------------
-- Subdomains
------------------------------------------------------------------------------

set local role hoa_staff;

select lives_ok(
  $$ select staff_console.change_subdomain('00000000-0000-4000-8000-0000000006e1', now(),
       '00000000-0000-4000-8000-0000000006a1', 'pgtap-addr-a2') $$,
  'staff change a subdomain through their function'
);
select results_eq(
  $$ select subdomain, retired_at is not null from staff_console.former_subdomain
     where association_id = '00000000-0000-4000-8000-0000000006a1' $$,
  $$ values ('pgtap-addr-a'::text, true) $$,
  'the old subdomain is kept as a former one, which staff can see'
);
select throws_ok(
  $$ select staff_console.change_subdomain('00000000-0000-4000-8000-0000000006e1', now(),
       '00000000-0000-4000-8000-0000000006b1', 'pgtap-addr-a') $$,
  '23505', null,
  'another Association can''t take a former subdomain'
);
select throws_ok(
  $$ select staff_console.change_subdomain('00000000-0000-4000-8000-0000000006e1', now(),
       '00000000-0000-4000-8000-0000000006b1', 'pgtap-addr-a2') $$,
  '23505', null,
  'another Association can''t take a current subdomain'
);
select throws_ok(
  $$ select staff_console.create_association('00000000-0000-4000-8000-0000000006e1', now(),
       gen_random_uuid(), 'Gamma Homeowners'' Association, Inc.', 'Lee', 'America/New_York', 'pgtap-addr-a', false, '720') $$,
  '23505', null,
  'a new Association can''t take a former subdomain'
);
select throws_ok(
  $$ select staff_console.change_subdomain('00000000-0000-4000-8000-0000000006e1', now(),
       '00000000-0000-4000-8000-0000000006a1', 'pgtap-addr-a2') $$,
  '23514', null,
  'changing to the current subdomain is refused'
);
select throws_ok(
  $$ select staff_console.change_subdomain('00000000-0000-4000-8000-0000000006e2', now(),
       '00000000-0000-4000-8000-0000000006a1', 'pgtap-addr-a3') $$,
  '42501', null,
  'only a staff member can change a subdomain'
);

reset role;
select results_eq(
  $$ select subdomain from public.association where id = '00000000-0000-4000-8000-0000000006a1' $$,
  $$ values ('pgtap-addr-a2'::text) $$,
  'the Association now has the new subdomain'
);
select results_eq(
  $$ select command, detail->>'from', detail->>'to' from public.audit_log
     where association_id = '00000000-0000-4000-8000-0000000006a1' and command = 'association.change_subdomain' $$,
  $$ values ('association.change_subdomain'::text, 'pgtap-addr-a'::text, 'pgtap-addr-a2'::text) $$,
  'the change is Mercurius activity'
);

set local role hoa_app;
select results_eq(
  $$ select matched, subdomain from public.site_address('pgtap-addr-a', null) $$,
  $$ values ('former_subdomain'::text, 'pgtap-addr-a2'::text) $$,
  'the address router finds a former subdomain, and the current one to redirect to'
);
select results_eq(
  $$ select matched from public.site_address('pgtap-addr-a2', null) $$,
  $$ values ('subdomain'::text) $$,
  'the address router finds the current subdomain'
);
select is_empty(
  $$ select 1 from public.site_address('pgtap-addr-nobody', null) $$,
  'an address nobody holds names nothing'
);
select ok(public.subdomain_in_use('pgtap-addr-a'), 'a former subdomain counts as in use');
select throws_ok($$ select 1 from public.former_subdomain $$, '42501', null,
  'the app role can''t read former subdomains directly');
reset role;

set local role hoa_staff;
select lives_ok(
  $$ select staff_console.change_subdomain('00000000-0000-4000-8000-0000000006e1', now(),
       '00000000-0000-4000-8000-0000000006a1', 'pgtap-addr-a') $$,
  'an Association may go back to its own former subdomain'
);
reset role;
set local role hoa_app;
select results_eq(
  $$ select matched from public.site_address('pgtap-addr-a', null) $$,
  $$ values ('subdomain'::text) $$,
  'a subdomain taken back is current again, not a redirect'
);
reset role;

------------------------------------------------------------------------------
-- Own domains
------------------------------------------------------------------------------

set local role hoa_staff;
select lives_ok(
  $$ select staff_console.connect_own_domain('00000000-0000-4000-8000-0000000006e1', now(),
       '00000000-0000-4000-8000-0000000006a1', 'alpha.pgtap.example',
       '[{"type":"A","name":"alpha.pgtap.example","value":"76.76.21.21"}]'::jsonb, false) $$,
  'staff connect an own domain through their function'
);
select results_eq(
  $$ select own_domain, own_domain_configured, own_domain_dns_records->0->>'value'
     from staff_console.association_setup where id = '00000000-0000-4000-8000-0000000006a1' $$,
  $$ values ('alpha.pgtap.example'::text, false, '76.76.21.21'::text) $$,
  'staff see the own domain, not yet configured, with its DNS records'
);
select throws_ok(
  $$ select staff_console.connect_own_domain('00000000-0000-4000-8000-0000000006e1', now(),
       '00000000-0000-4000-8000-0000000006a1', 'other.pgtap.example', '[]'::jsonb, false) $$,
  '23514', null,
  'an Association has one own domain at a time'
);
select throws_ok(
  $$ select staff_console.connect_own_domain('00000000-0000-4000-8000-0000000006e1', now(),
       '00000000-0000-4000-8000-0000000006b1', 'alpha.pgtap.example', '[]'::jsonb, false) $$,
  '23505', null,
  'a domain belongs to one Association at a time'
);
reset role;

set local role hoa_app;
select results_eq(
  $$ select matched, subdomain, own_domain, own_domain_configured from public.site_address(null, 'alpha.pgtap.example') $$,
  $$ values ('own_domain'::text, 'pgtap-addr-a'::text, 'alpha.pgtap.example'::text, false) $$,
  'the address router finds a connected own domain'
);
reset role;

-- A check that changes nothing records no event (D-239).
set local role hoa_staff;
select is(
  (select staff_console.record_own_domain_check('00000000-0000-4000-8000-0000000006e1', now(),
       '00000000-0000-4000-8000-0000000006a1', 'alpha.pgtap.example', false)),
  null,
  'a failed check on a domain not yet configured records nothing'
);
select is(
  (select staff_console.record_own_domain_check('00000000-0000-4000-8000-0000000006e1', now(),
       '00000000-0000-4000-8000-0000000006a1', 'alpha.pgtap.example', true)),
  'configured'::public.own_domain_change,
  'a check that finds the domain configured is recorded'
);
reset role;
set local role hoa_app;
select results_eq(
  $$ select own_domain_configured from public.site_address('pgtap-addr-a', null) $$,
  $$ values (true) $$,
  'once configured, the subdomain knows to redirect to it'
);
reset role;

set local role hoa_staff;
select is(
  (select staff_console.record_own_domain_check('00000000-0000-4000-8000-0000000006e1', now(),
       '00000000-0000-4000-8000-0000000006a1', 'alpha.pgtap.example', true)),
  null,
  'a passing check on a configured domain records nothing'
);
-- A failed check on a configured domain ends the redirect (D-239).
select is(
  (select staff_console.record_own_domain_check('00000000-0000-4000-8000-0000000006e1', now(),
       '00000000-0000-4000-8000-0000000006a1', 'alpha.pgtap.example', false)),
  'unconfigured'::public.own_domain_change,
  'a failed check on a configured domain records that it stopped working'
);
select results_eq(
  $$ select own_domain_configured, own_domain_unconfigured_at is not null
     from staff_console.association_setup where id = '00000000-0000-4000-8000-0000000006a1' $$,
  $$ values (false, true) $$,
  'staff see that the domain stopped working, and when'
);
reset role;
set local role hoa_app;
select results_eq(
  $$ select matched, own_domain, own_domain_configured from public.site_address('pgtap-addr-a', null) $$,
  $$ values ('subdomain'::text, 'alpha.pgtap.example'::text, false) $$,
  'once it stops working, the subdomain serves the site again'
);
reset role;

set local role hoa_staff;
select is(
  (select staff_console.record_own_domain_check('00000000-0000-4000-8000-0000000006e1', now(),
       '00000000-0000-4000-8000-0000000006a1', 'alpha.pgtap.example', false)),
  null,
  'a further failed check records nothing more'
);
select is(
  (select staff_console.record_own_domain_check('00000000-0000-4000-8000-0000000006e1', now(),
       '00000000-0000-4000-8000-0000000006a1', 'alpha.pgtap.example', true)),
  'configured'::public.own_domain_change,
  'a check that finds it configured again is recorded'
);
select results_eq(
  $$ select own_domain_configured, own_domain_unconfigured_at is null
     from staff_console.association_setup where id = '00000000-0000-4000-8000-0000000006a1' $$,
  $$ values (true, true) $$,
  'configured again, it no longer shows as stopped'
);
reset role;
set local role hoa_app;
select results_eq(
  $$ select own_domain_configured from public.site_address('pgtap-addr-a', null) $$,
  $$ values (true) $$,
  'configured again, the subdomain redirects to it again'
);
reset role;

select results_eq(
  $$ select array_agg(change::text order by sequence) from public.own_domain_event
     where association_id = '00000000-0000-4000-8000-0000000006a1' $$,
  $$ values (array['connected', 'configured', 'unconfigured', 'configured']::text[]) $$,
  'only the checks that changed something recorded an event'
);
select results_eq(
  $$ select array_agg(coalesce(detail->>'change', '-') order by id) from public.audit_log
     where association_id = '00000000-0000-4000-8000-0000000006a1' and command = 'domain.check' $$,
  $$ values (array['-', 'configured', '-', 'unconfigured', '-', 'configured']::text[]) $$,
  'every check is logged, with the event it recorded'
);

set local role hoa_staff;
select lives_ok(
  $$ select staff_console.release_own_domain('00000000-0000-4000-8000-0000000006e1', now(),
       '00000000-0000-4000-8000-0000000006a1', 'alpha.pgtap.example') $$,
  'staff release an own domain'
);
select lives_ok(
  $$ select staff_console.connect_own_domain('00000000-0000-4000-8000-0000000006e1', now(),
       '00000000-0000-4000-8000-0000000006b1', 'alpha.pgtap.example', '[]'::jsonb, false) $$,
  'a released domain can go to another Association'
);
reset role;
set local role hoa_app;
select results_eq(
  $$ select subdomain from public.site_address(null, 'alpha.pgtap.example') $$,
  $$ values ('pgtap-addr-b'::text) $$,
  'the released domain now names the other Association'
);
reset role;

select results_eq(
  $$ select array_agg(command order by id) from public.audit_log
     where association_id = '00000000-0000-4000-8000-0000000006a1' and command like 'domain.%' $$,
  $$ values (array['domain.connect', 'domain.check', 'domain.check', 'domain.check', 'domain.check',
                   'domain.check', 'domain.check', 'domain.release']::text[]) $$,
  'connecting, checking and releasing are each Mercurius activity'
);

------------------------------------------------------------------------------
-- An own domain's other form (D-240)
------------------------------------------------------------------------------

set local role hoa_staff;
select lives_ok(
  $$ select staff_console.connect_own_domain('00000000-0000-4000-8000-0000000006e1', now(),
       '00000000-0000-4000-8000-0000000006a1', 'www.gamma.pgtap.example',
       '[{"type":"CNAME","name":"www.gamma.pgtap.example","value":"cname.vercel-dns.com"}]'::jsonb, false,
       'gamma.pgtap.example', '[{"type":"A","name":"gamma.pgtap.example","value":"76.76.21.21"}]'::jsonb, null) $$,
  'staff connect an own domain with its other form'
);
select results_eq(
  $$ select own_domain_other_form, own_domain_other_form_dns_records->0->>'type', own_domain_other_form_refusal
     from staff_console.association_setup where id = '00000000-0000-4000-8000-0000000006a1' $$,
  $$ values ('gamma.pgtap.example'::text, 'A'::text, null::text) $$,
  'staff see the other form with its own DNS records'
);
select throws_ok(
  $$ select staff_console.connect_own_domain('00000000-0000-4000-8000-0000000006e1', now(),
       '00000000-0000-4000-8000-0000000006c1', 'gamma.pgtap.example', '[]'::jsonb, false) $$,
  '23505', null,
  'another Association''s other form can''t be connected as an own domain'
);
select throws_ok(
  $$ select staff_console.connect_own_domain('00000000-0000-4000-8000-0000000006e1', now(),
       '00000000-0000-4000-8000-0000000006c1', 'delta.pgtap.example', '[]'::jsonb, false,
       'www.gamma.pgtap.example', '[]'::jsonb, null) $$,
  '23505', null,
  'nor added as another other form'
);
select lives_ok(
  $$ select staff_console.connect_own_domain('00000000-0000-4000-8000-0000000006e1', now(),
       '00000000-0000-4000-8000-0000000006c1', 'epsilon.pgtap.example', '[]'::jsonb, false,
       'www.epsilon.pgtap.example', null, 'Vercel couldn''t add www.epsilon.pgtap.example (409).') $$,
  'an own domain is connected when hosting refuses its other form'
);
select results_eq(
  $$ select own_domain, own_domain_other_form, own_domain_other_form_dns_records, own_domain_other_form_refusal
     from staff_console.association_setup where id = '00000000-0000-4000-8000-0000000006c1' $$,
  $$ values ('epsilon.pgtap.example'::text, 'www.epsilon.pgtap.example'::text, null::jsonb,
             'Vercel couldn''t add www.epsilon.pgtap.example (409).'::text) $$,
  'staff see why the other form wasn''t added'
);
reset role;
select throws_ok(
  $$ insert into public.own_domain_event (association_id, domain, change, occurred_at, dns_records, other_form)
     values ('00000000-0000-4000-8000-0000000006c1', 'zeta.pgtap.example', 'connected', now(), '[]'::jsonb,
             'www.zeta.pgtap.example') $$,
  '23514', null,
  'an other form is either added, with its records, or refused, with the reason'
);
select results_eq(
  $$ select detail->>'otherForm', detail->'otherFormDnsRecords'->0->>'name', detail->>'otherFormRefusal'
     from public.audit_log where command = 'domain.connect'
       and association_id in ('00000000-0000-4000-8000-0000000006a1', '00000000-0000-4000-8000-0000000006c1')
       and detail ? 'otherForm'
     order by id $$,
  $$ values ('gamma.pgtap.example'::text, 'gamma.pgtap.example'::text, null::text),
            ('www.epsilon.pgtap.example'::text, null::text, 'Vercel couldn''t add www.epsilon.pgtap.example (409).'::text) $$,
  'connecting logs the other form, added or not'
);

set local role hoa_staff;
select lives_ok(
  $$ select staff_console.record_own_domain_check('00000000-0000-4000-8000-0000000006e1', now(),
       '00000000-0000-4000-8000-0000000006a1', 'www.gamma.pgtap.example', false, true) $$,
  'a check records what it found of the other form'
);
reset role;
select results_eq(
  $$ select (detail->>'configured')::boolean, detail->>'otherForm', (detail->>'otherFormConfigured')::boolean,
            (select own_domain_configured from staff_console.association_setup
             where id = '00000000-0000-4000-8000-0000000006a1')
     from public.audit_log
     where association_id = '00000000-0000-4000-8000-0000000006a1' and command = 'domain.check'
     order by id desc limit 1 $$,
  $$ values (false, 'gamma.pgtap.example'::text, true, false) $$,
  'a working other form is logged, and leaves the own domain unconfigured'
);

set local role hoa_staff;
select lives_ok(
  $$ select staff_console.release_own_domain('00000000-0000-4000-8000-0000000006e1', now(),
       '00000000-0000-4000-8000-0000000006a1', 'www.gamma.pgtap.example') $$,
  'staff release an own domain with its other form'
);
reset role;
select results_eq(
  $$ select detail->>'domain', detail->>'otherForm', public.own_domain_holder('gamma.pgtap.example')
     from public.audit_log
     where association_id = '00000000-0000-4000-8000-0000000006a1' and command = 'domain.release'
     order by id desc limit 1 $$,
  $$ values ('www.gamma.pgtap.example'::text, 'gamma.pgtap.example'::text, null::uuid) $$,
  'releasing logs the other form, which is nobody''s from then on'
);

------------------------------------------------------------------------------
-- Leaving Mercurius HOA
------------------------------------------------------------------------------

set local role hoa_staff;
select lives_ok(
  $$ select staff_console.record_departure('00000000-0000-4000-8000-0000000006e1', now(),
       '00000000-0000-4000-8000-0000000006b1', 'Dana Director', 'Letter of 1 December 2026') $$,
  'staff record that an Association has left'
);
select results_eq(
  $$ select own_domain, left_authorising_director from staff_console.association_setup
     where id = '00000000-0000-4000-8000-0000000006b1' $$,
  $$ values (null::text, 'Dana Director'::text) $$,
  'its own domain is released, and staff see the departure'
);
select throws_ok(
  $$ select staff_console.record_departure('00000000-0000-4000-8000-0000000006e1', now(),
       '00000000-0000-4000-8000-0000000006b1', 'Dana Director', 'Again') $$,
  '23514', null,
  'an Association leaves once'
);
select throws_ok(
  $$ select staff_console.change_subdomain('00000000-0000-4000-8000-0000000006e1', now(),
       '00000000-0000-4000-8000-0000000006b1', 'pgtap-addr-b2') $$,
  '23514', null,
  'staff can''t change the subdomain of an Association that has left'
);
select throws_ok(
  $$ select staff_console.invite_manager('00000000-0000-4000-8000-0000000006e1', now(),
       '00000000-0000-4000-8000-0000000006b1', 'new@pgtap-addr.test', 'hash', now() + interval '7 days',
       'Subject', 'Body', false) $$,
  '23514', null,
  'staff can''t invite a Manager to an Association that has left'
);
select lives_ok(
  $$ select staff_console.record_departure('00000000-0000-4000-8000-0000000006e1', now(),
       '00000000-0000-4000-8000-0000000006a1', 'Ari Director', 'E-mail of 2 December 2026') $$,
  'a live Association can leave too'
);
reset role;

select results_eq(
  $$ select change::text, reason from public.site_status_event
     where association_id = '00000000-0000-4000-8000-0000000006a1'
     order by occurred_at desc, sequence desc limit 1 $$,
  $$ values ('taken_offline'::text, 'The Association left Mercurius HOA.'::text) $$,
  'leaving takes a live site offline, on the director''s instruction'
);
select results_eq(
  $$ select detail->>'authorisingDirector', (detail->>'tookSiteOffline')::boolean from public.audit_log
     where association_id = '00000000-0000-4000-8000-0000000006a1' and command = 'association.leave' $$,
  $$ values ('Ari Director'::text, true) $$,
  'leaving is Mercurius activity'
);

set local role hoa_app;
select results_eq(
  $$ select read_only from public.site_address('pgtap-addr-a', null) $$,
  $$ values (true) $$,
  'the address router knows the Association has left'
);

select set_config('app.association_id', '00000000-0000-4000-8000-0000000006a1', true);
select results_eq(
  $$ select display_name from public.association $$,
  $$ values ('Alpha'::text) $$,
  'its records can still be read'
);
select throws_ok(
  $$ insert into public.association_budget (association_id, fiscal_year, amount_cents, recorded_at)
     values ('00000000-0000-4000-8000-0000000006a1', 2027, 100, now()) $$,
  '42501', null,
  'a new record is refused'
);
select throws_ok(
  $$ insert into public.site_status_event (association_id, change, occurred_at, authorising_director, previous_website)
     values ('00000000-0000-4000-8000-0000000006a1', 'launched', now(), 'A Director', 'none') $$,
  '42501', null,
  'its site can''t be launched again'
);
select results_eq(
  $$ with changed as (update public.association set display_name = 'Changed' returning 1) select count(*)::int from changed $$,
  $$ values (0) $$,
  'a change to an existing record changes nothing'
);
select lives_ok(
  $$ insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command)
     values ('00000000-0000-4000-8000-0000000006a1', now(), 'manager', gen_random_uuid(), 'A Manager', 'roster.export') $$,
  'a logged export is still recorded'
);
select results_eq(
  $$ select authorising_director from public.association_departure $$,
  $$ values ('Ari Director'::text) $$,
  'the Workspace reads its own departure'
);
reset role;

-- Every table the app role writes an Association's records to refuses the write
-- once it has left, so a table added later can't forget.
select is(
  (select array_agg(c.relname::text order by c.relname)
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r'
       and c.relname not in ('audit_log', 'email_delivery')
       and (c.relname = 'association' or exists (
         select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'association_id' and not a.attisdropped))
       and (has_table_privilege('hoa_app', c.oid, 'INSERT') or has_table_privilege('hoa_app', c.oid, 'UPDATE'))
       and not (
         exists (select 1 from pg_policy p where p.polrelid = c.oid and not p.polpermissive and p.polcmd = 'a')
         and exists (select 1 from pg_policy p where p.polrelid = c.oid and not p.polpermissive and p.polcmd = 'w')
       )),
  null,
  'every Association table the app role writes refuses writes once the Association has left'
);

select * from finish();
rollback;