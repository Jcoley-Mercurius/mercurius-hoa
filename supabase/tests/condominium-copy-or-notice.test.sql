-- Database boundaries for a condominium's copy-or-notice duties and director
-- certificates (§ 718.111(13), § 718.112(2)(d)5.b.; D-282, D-283): its only
-- duty is the financial report's, ticked done only with a delivery affidavit
-- filed under Affidavits, and a director's entry takes a written certification.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(9);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone, governing_chapter) values
  ('00000000-0000-4000-8000-0000000017a0', now(), 'pgtap-copy-condo', false, 'Beta Condominium', 'Lee', 'America/New_York', '718');
insert into public.director_entry (
  id, association_id, director_name, took_office_on, took_office_by, created_at, created_by_id, created_by_name
) values
  ('00000000-0000-4000-8000-0000000017d1', '00000000-0000-4000-8000-0000000017a0', 'Tasha Brooks', '2026-10-07',
   'elected', now(), gen_random_uuid(), 'Dana Whitfield');
insert into public.association_document (id, association_id, section, fiscal_year, proposed, created_at) values
  ('00000000-0000-4000-8000-0000000017f1', '00000000-0000-4000-8000-0000000017a0', 'financial_reports', 2025, false, now()),
  ('00000000-0000-4000-8000-0000000017f2', '00000000-0000-4000-8000-0000000017a0', 'financial_reports', 2024, false, now()),
  ('00000000-0000-4000-8000-0000000017b1', '00000000-0000-4000-8000-0000000017a0', 'budgets', 2027, false, now()),
  ('00000000-0000-4000-8000-0000000017e1', '00000000-0000-4000-8000-0000000017a0', 'affidavits', null, false, now()),
  ('00000000-0000-4000-8000-0000000017e2', '00000000-0000-4000-8000-0000000017a0', 'minutes', null, false, now());

grant usage on schema extensions to hoa_app;

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000017a0', true);

select lives_ok(
  $$ insert into public.association_document (id, association_id, section, director_entry_id, certificate_kind, created_at)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000017a0', 'director_certifications',
             '00000000-0000-4000-8000-0000000017d1', 'written_certification', now()) $$,
  'a written certification is filed under its director'
);
select throws_ok(
  $$ insert into public.copy_or_notice_done (document_id, association_id, done_on, recorded_at, recorded_by_id, recorded_by_name)
     values ('00000000-0000-4000-8000-0000000017b1', '00000000-0000-4000-8000-0000000017a0', '2026-12-01', now(),
             gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', 'A condominium''s only copy-or-notice duty is the financial report''s (§ 718.111(13)).',
  'a condominium''s adopted budget has no duty'
);
select throws_ok(
  $$ insert into public.copy_or_notice_done (document_id, association_id, done_on, recorded_at, recorded_by_id, recorded_by_name)
     values ('00000000-0000-4000-8000-0000000017f1', '00000000-0000-4000-8000-0000000017a0', '2026-12-01', now(),
             gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', 'A condominium''s financial report delivery is ticked done with its affidavit (§ 718.111(13)).',
  'its financial report is not ticked done without the affidavit'
);
select throws_ok(
  $$ insert into public.copy_or_notice_done
       (document_id, association_id, done_on, recorded_at, recorded_by_id, recorded_by_name, affidavit_document_id)
     values ('00000000-0000-4000-8000-0000000017f1', '00000000-0000-4000-8000-0000000017a0', '2026-12-01', now(),
             gen_random_uuid(), 'Dana Whitfield', '00000000-0000-4000-8000-0000000017e2') $$,
  '23514', 'The delivery affidavit is filed under Affidavits.',
  'the affidavit is filed under Affidavits'
);
select throws_ok(
  $$ insert into public.copy_or_notice_done
       (document_id, association_id, not_done_reason, recorded_at, recorded_by_id, recorded_by_name, affidavit_document_id)
     values ('00000000-0000-4000-8000-0000000017f1', '00000000-0000-4000-8000-0000000017a0', 'Missed', now(),
             gen_random_uuid(), 'Dana Whitfield', '00000000-0000-4000-8000-0000000017e1') $$,
  '23514', null,
  'only a tick done carries an affidavit'
);
select lives_ok(
  $$ insert into public.copy_or_notice_done
       (document_id, association_id, done_on, recorded_at, recorded_by_id, recorded_by_name, affidavit_document_id)
     values ('00000000-0000-4000-8000-0000000017f1', '00000000-0000-4000-8000-0000000017a0', '2026-12-01', now(),
             gen_random_uuid(), 'Dana Whitfield', '00000000-0000-4000-8000-0000000017e1') $$,
  'it is ticked done with its affidavit'
);
select lives_ok(
  $$ insert into public.copy_or_notice_done (document_id, association_id, not_done_reason, recorded_at, recorded_by_id, recorded_by_name)
     values ('00000000-0000-4000-8000-0000000017f2', '00000000-0000-4000-8000-0000000017a0', 'Missed the deadline', now(),
             gen_random_uuid(), 'Dana Whitfield') $$,
  'closing it as Not done needs no affidavit'
);
select is(
  (select affidavit_document_id from public.copy_or_notice_done where document_id = '00000000-0000-4000-8000-0000000017f1'),
  '00000000-0000-4000-8000-0000000017e1'::uuid,
  'the tick records its affidavit'
);
select throws_ok(
  $$ update public.copy_or_notice_done set affidavit_document_id = null $$,
  '42501', null,
  'and keeps it: ticks are insert-only'
);

select * from finish();
rollback;
