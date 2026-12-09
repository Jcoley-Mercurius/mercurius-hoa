-- The mercurius schema (D-104, D-112, D-120, D-121, D-152): the Workspace role
-- can't read it; the Staff Console role reads it and writes only through its
-- functions, each logged; Referral Terms versions and acceptances are insert-only,
-- and a correction is a new entry with a reason; demo and real never mix.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(37);

insert into staff."user" (id, name, email) values
  ('00000000-0000-4000-8000-0000000062e1', 'Sam Staff', 'sam@pgtap-vendors.test');

grant usage on schema extensions to hoa_app, hoa_staff;

-- A file as the file store describes a kept one.
create function pg_temp.file(p_id uuid) returns jsonb language sql as $$
  select jsonb_build_object(
    'id', p_id, 'storageKey', 'mercurius/' || p_id::text, 'contentType', 'application/pdf',
    'sizeBytes', 10, 'sha256', repeat('a', 64), 'fileName', 'terms.pdf'
  )
$$;
grant execute on function pg_temp.file(uuid) to hoa_app, hoa_staff;

create function pg_temp.details(p_name text) returns jsonb language sql as $$
  select jsonb_build_object(
    'businessName', p_name, 'contactName', 'Lee Owner', 'email', 'Office@Example.com',
    'phone', '(239) 555-0100', 'website', null, 'services', 'Landscape maintenance'
  )
$$;
grant execute on function pg_temp.details(text) to hoa_app, hoa_staff;

------------------------------------------------------------------------------
-- The Workspace role can't read the schema at all.
------------------------------------------------------------------------------

select ok(
  not has_schema_privilege('hoa_app', 'mercurius', 'usage'),
  'the Workspace role has no usage on the mercurius schema'
);

set local role hoa_app;

select throws_ok($$ select * from mercurius.vendor $$, '42501', null, 'the Workspace role can''t read Vendor records');
select throws_ok($$ select * from mercurius.referral_terms $$, '42501', null, 'or Referral Terms versions');
select throws_ok($$ select * from mercurius.referral_terms_acceptance $$, '42501', null, 'or acceptances');
select throws_ok($$ select * from mercurius.audit_log $$, '42501', null, 'or the Mercurius-side audit log');
select throws_ok(
  $$ select staff_console.add_vendor('00000000-0000-4000-8000-0000000062e1', now(), gen_random_uuid(), 'MP-1', pg_temp.details('X')) $$,
  '42501', null,
  'nor call the Staff Console''s functions'
);

reset role;

------------------------------------------------------------------------------
-- Staff write only through the functions.
------------------------------------------------------------------------------

set local role hoa_staff;

select lives_ok($$ select count(*) from mercurius.current_vendor $$, 'the Staff Console reads Vendor records');
select throws_ok(
  $$ insert into mercurius.vendor (id, marketplace_id, demo, created_at, created_by_id, created_by_name)
     values (gen_random_uuid(), 'MP-DIRECT', false, now(), gen_random_uuid(), 'Sam') $$,
  '42501', null,
  'but never writes them directly'
);

select lives_ok(
  $$ select staff_console.publish_referral_terms('00000000-0000-4000-8000-0000000062e1', now(),
       '00000000-0000-4000-8000-0000000062a1', 'pgTAP terms 62', (now() at time zone 'America/New_York')::date + 1, 750,
       pg_temp.file('00000000-0000-4000-8000-0000000062f1')) $$,
  'staff publish a Referral Terms version'
);
select throws_ok(
  $$ select staff_console.publish_referral_terms('00000000-0000-4000-8000-0000000062e1', now(),
       gen_random_uuid(), 'pgTAP terms 62 backdated', (now() at time zone 'America/New_York')::date - 1, 750, pg_temp.file(gen_random_uuid())) $$,
  '23514', null,
  'never effective before today'
);
select throws_ok(
  $$ select staff_console.publish_referral_terms('00000000-0000-4000-8000-0000000062e1', now(),
       gen_random_uuid(), 'PGTAP TERMS 62', (now() at time zone 'America/New_York')::date + 2, 750, pg_temp.file(gen_random_uuid())) $$,
  '23505', null,
  'and under a label of its own'
);

select lives_ok(
  $$ select staff_console.add_vendor('00000000-0000-4000-8000-0000000062e1', now(),
       '00000000-0000-4000-8000-0000000062b1', 'MP-PGTAP-62', pg_temp.details('Palm Coast Lawns')) $$,
  'staff add a Vendor record'
);
select is(
  (select email from mercurius.current_vendor where id = '00000000-0000-4000-8000-0000000062b1'),
  'office@example.com',
  'with its copied details'
);
select throws_ok(
  $$ select staff_console.add_vendor('00000000-0000-4000-8000-0000000062e1', now(), gen_random_uuid(), 'mp-pgtap-62', pg_temp.details('Other')) $$,
  '23505', null,
  'one record per Marketplace Vendor'
);
select throws_ok(
  $$ select staff_console.add_vendor('00000000-0000-4000-8000-0000000062e1', now(), gen_random_uuid(), 'DEMO-9062', pg_temp.details('Fake')) $$,
  '23514', null,
  'and never a demo one'
);
select throws_ok(
  $$ select staff_console.add_vendor(gen_random_uuid(), now(), gen_random_uuid(), 'MP-NOBODY', pg_temp.details('Nobody')) $$,
  '42501', null,
  'only Mercurius Staff act'
);

select lives_ok(
  $$ select staff_console.edit_vendor_details('00000000-0000-4000-8000-0000000062e1', now(),
       '00000000-0000-4000-8000-0000000062b1', pg_temp.details('Palm Coast Lawns LLC')) $$,
  'a change of details is a new version'
);
select is(
  (select array_agg(business_name order by id) from mercurius.vendor_details where vendor_id = '00000000-0000-4000-8000-0000000062b1'),
  array['Palm Coast Lawns', 'Palm Coast Lawns LLC'],
  'and the earlier one is kept'
);
select throws_ok(
  $$ select staff_console.edit_vendor_details('00000000-0000-4000-8000-0000000062e1', now(),
       '00000000-0000-4000-8000-0000000062b1', pg_temp.details('Palm Coast Lawns LLC')) $$,
  '23514', null,
  'a change that changes nothing is refused'
);

select lives_ok(
  $$ select staff_console.record_terms_acceptance('00000000-0000-4000-8000-0000000062e1', now(),
       '00000000-0000-4000-8000-0000000062c1', '00000000-0000-4000-8000-0000000062b1',
       jsonb_build_object('termsId', '00000000-0000-4000-8000-0000000062a1', 'acceptedOn', (now() at time zone 'America/New_York')::date,
         'signerName', 'Lee Owner', 'signerTitle', 'Owner', 'method', 'signed_copy'),
       pg_temp.file('00000000-0000-4000-8000-0000000062f2')) $$,
  'staff record an acceptance'
);
select throws_ok(
  $$ select staff_console.record_terms_acceptance('00000000-0000-4000-8000-0000000062e1', now(),
       gen_random_uuid(), '00000000-0000-4000-8000-0000000062b1',
       jsonb_build_object('termsId', '00000000-0000-4000-8000-0000000062a1', 'acceptedOn', (now() at time zone 'America/New_York')::date + 1,
         'signerName', 'Lee Owner', 'signerTitle', 'Owner', 'method', 'signed_copy'),
       pg_temp.file(gen_random_uuid())) $$,
  '23514', null,
  'never accepted in the future'
);

------------------------------------------------------------------------------
-- A correction is a new entry with a reason; the mistaken one stays.
------------------------------------------------------------------------------

select throws_ok(
  $$ select staff_console.correct_terms_acceptance('00000000-0000-4000-8000-0000000062e1', now(),
       gen_random_uuid(), '00000000-0000-4000-8000-0000000062c1',
       jsonb_build_object('termsId', '00000000-0000-4000-8000-0000000062a1', 'acceptedOn', (now() at time zone 'America/New_York')::date,
         'signerName', 'Lee Owner', 'signerTitle', 'President', 'method', 'signed_copy'),
       null, '  ') $$,
  '23514', null,
  'a correction needs a reason'
);
select lives_ok(
  $$ select staff_console.correct_terms_acceptance('00000000-0000-4000-8000-0000000062e1', now(),
       '00000000-0000-4000-8000-0000000062c2', '00000000-0000-4000-8000-0000000062c1',
       jsonb_build_object('termsId', '00000000-0000-4000-8000-0000000062a1', 'acceptedOn', (now() at time zone 'America/New_York')::date,
         'signerName', 'Lee Owner', 'signerTitle', 'President', 'method', 'signed_copy'),
       null, 'The signer is the company''s President, not its Owner.') $$,
  'staff correct an acceptance with a reason'
);
select results_eq(
  $$ select id, signer_title, corrects_id, correction_reason, file_id from mercurius.referral_terms_acceptance
     where vendor_id = '00000000-0000-4000-8000-0000000062b1' order by recorded_at, corrects_id nulls first $$,
  $$ values
       ('00000000-0000-4000-8000-0000000062c1'::uuid, 'Owner', null::uuid, null::text, '00000000-0000-4000-8000-0000000062f2'::uuid),
       ('00000000-0000-4000-8000-0000000062c2'::uuid, 'President', '00000000-0000-4000-8000-0000000062c1'::uuid,
        'The signer is the company''s President, not its Owner.', '00000000-0000-4000-8000-0000000062f2'::uuid) $$,
  'as a new entry naming the one it replaces, which stays, keeping its file'
);
select throws_ok(
  $$ select staff_console.correct_terms_acceptance('00000000-0000-4000-8000-0000000062e1', now(),
       gen_random_uuid(), '00000000-0000-4000-8000-0000000062c1',
       jsonb_build_object('termsId', '00000000-0000-4000-8000-0000000062a1', 'acceptedOn', (now() at time zone 'America/New_York')::date,
         'signerName', 'Lee Owner', 'signerTitle', 'CEO', 'method', 'signed_copy'),
       null, 'Again') $$,
  '23505', null,
  'an entry is corrected once; its correction is corrected instead'
);

------------------------------------------------------------------------------
-- Insert-only: no grant, and no change even by the owner.
------------------------------------------------------------------------------

select throws_ok(
  $$ update mercurius.referral_terms set rate_basis_points = 500 $$,
  '42501', null,
  'the Staff Console can''t change a Referral Terms version'
);
select throws_ok(
  $$ delete from mercurius.referral_terms_acceptance $$,
  '42501', null,
  'or delete an acceptance'
);

reset role;

select throws_ok(
  $$ update mercurius.referral_terms set rate_basis_points = 500 where id = '00000000-0000-4000-8000-0000000062a1' $$,
  '42501', null,
  'nobody changes a Referral Terms version'
);
select throws_ok(
  $$ update mercurius.referral_terms_acceptance set signer_title = 'CEO' where id = '00000000-0000-4000-8000-0000000062c2' $$,
  '42501', null,
  'or an acceptance'
);
select throws_ok(
  $$ delete from mercurius.referral_terms_acceptance where id = '00000000-0000-4000-8000-0000000062c1' $$,
  '42501', null,
  'or deletes one'
);

select is(
  (select array_agg(command order by id) from mercurius.audit_log
     where actor_id = '00000000-0000-4000-8000-0000000062e1'),
  array['referral_terms.publish', 'vendor.add', 'vendor.edit_details', 'referral_terms.record_acceptance',
    'referral_terms.correct_acceptance'],
  'every change has its entry in the Mercurius-side audit log'
);

------------------------------------------------------------------------------
-- Demo: only the seed makes them, only demo with demo, and only once (D-152).
------------------------------------------------------------------------------

set local role hoa_app;

select lives_ok(
  $$ select staff.seed_demo_referral_terms('00000000-0000-4000-8000-0000000062e1', now(),
       gen_random_uuid(), 'Demonstration terms', (now() at time zone 'America/New_York')::date, 500, pg_temp.file(gen_random_uuid())) $$,
  'the seed, as the Workspace role, makes the demo terms'
);
select is(
  staff.seed_demo_referral_terms('00000000-0000-4000-8000-0000000062e1', now(),
    gen_random_uuid(), 'Demonstration terms', (now() at time zone 'America/New_York')::date, 500, pg_temp.file(gen_random_uuid())),
  staff.demo_referral_terms_id(),
  'only once: a later reset finds them made'
);
select throws_ok(
  $$ select staff.seed_demo_vendor('00000000-0000-4000-8000-0000000062e1', now(), gen_random_uuid(), 'MP-REAL',
       pg_temp.details('Real'), gen_random_uuid(),
       jsonb_build_object('termsId', staff.demo_referral_terms_id(), 'acceptedOn', (now() at time zone 'America/New_York')::date,
         'signerName', 'A', 'signerTitle', 'B', 'method', 'email'),
       pg_temp.file(gen_random_uuid())) $$,
  '23514', null,
  'the seed makes only demo Vendors'
);
select throws_ok(
  $$ select staff.seed_demo_vendor('00000000-0000-4000-8000-0000000062e1', now(), gen_random_uuid(), 'DEMO-9062',
       pg_temp.details('Demo'), gen_random_uuid(),
       jsonb_build_object('termsId', '00000000-0000-4000-8000-0000000062a1', 'acceptedOn', (now() at time zone 'America/New_York')::date,
         'signerName', 'A', 'signerTitle', 'B', 'method', 'email'),
       pg_temp.file(gen_random_uuid())) $$,
  '23503', null,
  'and a demo Vendor never accepts real terms'
);
select lives_ok(
  $$ select staff.seed_demo_vendor('00000000-0000-4000-8000-0000000062e1', now(), '00000000-0000-4000-8000-0000000062b9',
       'DEMO-9062', pg_temp.details('Demo Lawns'), gen_random_uuid(),
       jsonb_build_object('termsId', staff.demo_referral_terms_id(), 'acceptedOn', (now() at time zone 'America/New_York')::date,
         'signerName', 'A', 'signerTitle', 'B', 'method', 'email'),
       pg_temp.file(gen_random_uuid())) $$,
  'it makes a demo Vendor that accepted the demo terms'
);

reset role;
set local role hoa_staff;

select throws_ok(
  $$ select staff_console.edit_vendor_details('00000000-0000-4000-8000-0000000062e1', now(),
       '00000000-0000-4000-8000-0000000062b9', pg_temp.details('Renamed')) $$,
  '23514', null,
  'which staff can''t change in the Staff Console'
);

reset role;

select * from finish();
rollback;
