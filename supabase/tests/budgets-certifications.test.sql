-- Database boundaries for budgets, financial reports and director certifications
-- (D-093, D-097, D-098, D-122): only a budget or financial report has a fiscal
-- year, and each has one; only a budget is proposed; a fiscal year has one
-- adopted budget, one proposed budget and one report; a certificate is in
-- section i under a director's entry in its Association; a copy-or-notice tick
-- needs a duty and is made once; every new table is insert-only and scoped to
-- its Association.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(18);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000002ae', now(), 'pgtap-fiscal-a', false, 'Alpha HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000002be', now(), 'pgtap-fiscal-b', false, 'Beta HOA', 'Lee', 'America/New_York');
insert into public.director_entry (
  id, association_id, director_name, took_office_on, took_office_by, created_at, created_by_id, created_by_name
) values
  ('00000000-0000-4000-8000-00000002ae01', '00000000-0000-4000-8000-0000000002ae', 'Marjorie Keane', '2023-03-09',
   'elected', now(), gen_random_uuid(), 'Dana Whitfield'),
  ('00000000-0000-4000-8000-00000002be01', '00000000-0000-4000-8000-0000000002be', 'Someone Else', '2023-03-09',
   'elected', now(), gen_random_uuid(), 'Dana Whitfield');
insert into public.association_document (id, association_id, section, fiscal_year, proposed, created_at) values
  ('00000000-0000-4000-8000-00000002aed1', '00000000-0000-4000-8000-0000000002ae', 'budgets', 2026, false, now()),
  ('00000000-0000-4000-8000-00000002aed2', '00000000-0000-4000-8000-0000000002ae', 'rules', null, false, now());

grant usage on schema extensions to hoa_app;

------------------------------------------------------------------------------
-- As hoa_app, scoped to Alpha.
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000002ae', true);

-- ---- Fiscal years (D-098) ----

select throws_ok(
  $$ insert into public.association_document (id, association_id, section, created_at)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000002ae', 'financial_reports', now()) $$,
  '23514', 'A budget or financial report is for a fiscal year.',
  'a financial report has a fiscal year'
);
select throws_ok(
  $$ insert into public.association_document (id, association_id, section, fiscal_year, created_at)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000002ae', 'insurance', 2026, now()) $$,
  '23514', 'Only a budget or financial report has a fiscal year.',
  'nothing else has a fiscal year'
);
select throws_ok(
  $$ insert into public.association_document (id, association_id, section, fiscal_year, proposed, created_at)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000002ae', 'financial_reports', 2025, true, now()) $$,
  '23514', null,
  'only a budget is proposed'
);
select throws_ok(
  $$ insert into public.association_document (id, association_id, section, fiscal_year, created_at)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000002ae', 'budgets', 2026, now()) $$,
  '23505', null,
  'a fiscal year has one adopted budget'
);
select lives_ok(
  $$ insert into public.association_document (id, association_id, section, fiscal_year, proposed, created_at)
     values ('00000000-0000-4000-8000-00000002aed3', '00000000-0000-4000-8000-0000000002ae', 'budgets', 2027, true, now()) $$,
  'a proposed budget is a document of its own'
);
select throws_ok(
  $$ insert into public.association_document (id, association_id, section, fiscal_year, proposed, created_at)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000002ae', 'budgets', 2027, true, now()) $$,
  '23505', null,
  'and a fiscal year has one proposed budget'
);

-- ---- Director certificates (D-093) ----

select throws_ok(
  $$ insert into public.association_document (id, association_id, section, created_at)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000002ae', 'director_certifications', now()) $$,
  '23514', 'A director certificate is filed under its director''s entry.',
  'a certificate is filed under a director''s entry'
);
select throws_ok(
  $$ insert into public.association_document (id, association_id, section, director_entry_id, certificate_kind, created_at)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000002ae', 'other_documents',
             '00000000-0000-4000-8000-00000002ae01', 'education', now()) $$,
  '23514', 'Only a director certificate has a director''s entry.',
  'only a certificate has a director''s entry'
);
select throws_ok(
  $$ insert into public.association_document (id, association_id, section, director_entry_id, created_at)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000002ae', 'director_certifications',
             '00000000-0000-4000-8000-00000002ae01', now()) $$,
  '23514', null,
  'a certificate has its kind'
);
select throws_ok(
  $$ insert into public.association_document (id, association_id, section, director_entry_id, certificate_kind, created_at)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000002ae', 'director_certifications',
             '00000000-0000-4000-8000-00000002be01', 'education', now()) $$,
  '23503', null,
  'a certificate''s entry is in its Association'
);
select lives_ok(
  $$ insert into public.association_document (id, association_id, section, director_entry_id, certificate_kind, created_at)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000002ae', 'director_certifications',
             '00000000-0000-4000-8000-00000002ae01', 'continuing_education', now()) $$,
  'a continuing-education certificate is filed under its director'
);
select is(
  (select count(*)::int from public.director_entry),
  1,
  'only the scoped Association''s director entries are visible'
);

-- ---- Copy-or-notice ticks (D-097) ----

select throws_ok(
  $$ insert into public.copy_or_notice_done (document_id, association_id, done_on, recorded_at, recorded_by_id, recorded_by_name)
     values ('00000000-0000-4000-8000-00000002aed2', '00000000-0000-4000-8000-0000000002ae', '2026-11-16', now(),
             gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', 'Only an amendment, an adopted budget or a financial report has a copy-or-notice duty.',
  'the rules have no copy-or-notice duty'
);
select throws_ok(
  $$ insert into public.copy_or_notice_done (document_id, association_id, done_on, recorded_at, recorded_by_id, recorded_by_name)
     values ('00000000-0000-4000-8000-00000002aed3', '00000000-0000-4000-8000-0000000002ae', '2026-11-16', now(),
             gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', 'Only an amendment, an adopted budget or a financial report has a copy-or-notice duty.',
  'nor does a proposed budget'
);
select lives_ok(
  $$ insert into public.copy_or_notice_done (document_id, association_id, done_on, recorded_at, recorded_by_id, recorded_by_name)
     values ('00000000-0000-4000-8000-00000002aed1', '00000000-0000-4000-8000-0000000002ae', '2026-11-16', now(),
             gen_random_uuid(), 'Dana Whitfield') $$,
  'an adopted budget''s duty is ticked done'
);
select throws_ok(
  $$ insert into public.copy_or_notice_done (document_id, association_id, done_on, recorded_at, recorded_by_id, recorded_by_name)
     values ('00000000-0000-4000-8000-00000002aed1', '00000000-0000-4000-8000-0000000002ae', '2026-11-17', now(),
             gen_random_uuid(), 'Dana Whitfield') $$,
  '23505', null,
  'once'
);

-- ---- Insert-only (D-122) ----

select throws_ok(
  $$ update public.director_entry set director_name = 'Changed' $$,
  '42501', null,
  'a director''s entry can''t be changed'
);
select throws_ok(
  $$ delete from public.copy_or_notice_done $$,
  '42501', null,
  'a tick can''t be deleted'
);

select * from finish();
rollback;
