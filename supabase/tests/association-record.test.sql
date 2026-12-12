-- Database boundaries for the Association record and stored files (D-069, D-079,
-- D-094, D-122, D-123, D-258): files stay with their Association, are
-- insert-only, and the record's rules hold even for a write that skips the
-- commands.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(17);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000000a1', now(), 'pgtap-record-a', false, 'Alpha HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000000b1', now(), 'pgtap-record-b', false, 'Beta HOA', 'Lee', 'America/New_York');
insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone, governing_chapter) values
  ('00000000-0000-4000-8000-0000000000c1', now(), 'pgtap-record-c', false, 'Gamma Condominium', 'Lee', 'America/New_York', '718');
insert into public.stored_file (id, association_id, storage_key, content_type, size_bytes, sha256, stored_at) values
  ('00000000-0000-4000-8000-0000000000fa', '00000000-0000-4000-8000-0000000000a1', 'pgtap/a', 'image/jpeg', 10,
   repeat('a', 64), now()),
  ('00000000-0000-4000-8000-0000000000fb', '00000000-0000-4000-8000-0000000000b1', 'pgtap/b', 'image/jpeg', 10,
   repeat('b', 64), now());

grant usage on schema extensions to hoa_app;

------------------------------------------------------------------------------
-- As hoa_app, scoped to Alpha.
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000000a1', true);

select results_eq(
  $$ select storage_key from public.stored_file where storage_key like 'pgtap/%' $$,
  $$ values ('pgtap/a') $$,
  'only the scoped Association''s files are visible'
);
select throws_ok(
  $$ insert into public.stored_file (id, association_id, storage_key, content_type, size_bytes, sha256, stored_at)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000b1', 'pgtap/x', 'image/png', 1, repeat('c', 64), now()) $$,
  '42501', null,
  'a file cannot be recorded for another Association'
);
select throws_ok(
  $$ update public.stored_file set storage_key = 'pgtap/moved' where id = '00000000-0000-4000-8000-0000000000fa' $$,
  '42501', null,
  'a stored file cannot be changed'
);
select throws_ok(
  $$ update public.association
     set homepage_photo_file_id = '00000000-0000-4000-8000-0000000000fb', homepage_photo_alt_text = 'Theirs'
     where id = '00000000-0000-4000-8000-0000000000a1' $$,
  '23503', null,
  'the homepage photo cannot be another Association''s file'
);
select lives_ok(
  $$ update public.association
     set homepage_photo_file_id = '00000000-0000-4000-8000-0000000000fa', homepage_photo_alt_text = 'Ours'
     where id = '00000000-0000-4000-8000-0000000000a1' $$,
  'the homepage photo can be the Association''s own file'
);
select throws_ok(
  $$ update public.association set homepage_photo_alt_text = null where id = '00000000-0000-4000-8000-0000000000a1' $$,
  '23514', null,
  'a homepage photo always has its description'
);
select throws_ok(
  $$ update public.association set board_meeting_bylaws_own_rule = true where id = '00000000-0000-4000-8000-0000000000a1' $$,
  '23514', null,
  'the bylaws'' Board Meeting rule needs its summary'
);
select throws_ok(
  $$ update public.association set financial_report_bylaws_month = 2, financial_report_bylaws_day = 29
     where id = '00000000-0000-4000-8000-0000000000a1' $$,
  '23514', null,
  'the bylaws'' financial-report date must come round every year'
);
select throws_ok(
  $$ update public.association set financial_report_bylaws_month = 3 where id = '00000000-0000-4000-8000-0000000000a1' $$,
  '23514', null,
  'the financial-report date has both a month and a day, or neither'
);
select throws_ok(
  $$ delete from public.stored_file $$, '42501', null,
  'the app role cannot delete a stored file'
);

-- The governing chapter (D-258).
select results_eq(
  $$ select governing_chapter, contains_timeshare_units from public.association $$,
  $$ values ('720'::text, false) $$,
  'an Association created without a chapter reads as Chapter 720, with no timeshare units'
);
select throws_ok(
  $$ update public.association set governing_chapter = '718' where id = '00000000-0000-4000-8000-0000000000a1' $$,
  '42501', null,
  'the Manager cannot change the governing chapter'
);
select throws_ok(
  $$ update public.association set contains_timeshare_units = true where id = '00000000-0000-4000-8000-0000000000a1' $$,
  '23514', null,
  'a Chapter 720 Association cannot contain timeshare units'
);

select set_config('app.association_id', '00000000-0000-4000-8000-0000000000c1', true);
select lives_ok(
  $$ update public.association set contains_timeshare_units = true where id = '00000000-0000-4000-8000-0000000000c1' $$,
  'a condominium''s Manager can record that it contains timeshare units'
);

reset role;

select throws_ok(
  $$ insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone, governing_chapter)
     values (gen_random_uuid(), now(), 'pgtap-record-d', false, 'Delta', 'Lee', 'America/New_York', '719') $$,
  '23514', null,
  'the governing chapter is 720 or 718'
);

------------------------------------------------------------------------------
-- Storage: both buckets exist and are private (D-123).
------------------------------------------------------------------------------

select results_eq(
  $$ select id, public from storage.buckets where id in ('quarantine', 'records') order by id $$,
  $$ values ('quarantine'::text, false), ('records'::text, false) $$,
  'the quarantine and records buckets are private'
);
select is_empty(
  $$ select policyname from pg_policies
     where schemaname = 'storage' and tablename = 'objects'
       and (qual like '%quarantine%' or qual like '%records%'
            or with_check like '%quarantine%' or with_check like '%records%') $$,
  'no Storage policy opens either bucket to the API roles'
);

select * from finish();
rollback;
