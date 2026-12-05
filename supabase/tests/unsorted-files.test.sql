-- Database boundaries for the Unsorted tray (D-141, D-122): a tray file is a
-- kept file of its own Association; a version records the file it was sorted
-- from only as its first version, and only when that file is its posted copy or
-- its original; a file is sorted once; the tray is insert-only and scoped to its
-- Association.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(9);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000003ae', now(), 'pgtap-unsorted-a', false, 'Alpha HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000003be', now(), 'pgtap-unsorted-b', false, 'Beta HOA', 'Lee', 'America/New_York');
insert into public.stored_file (id, association_id, storage_key, content_type, size_bytes, sha256, stored_at) values
  ('00000000-0000-4000-8000-00000003aef1', '00000000-0000-4000-8000-0000000003ae', 'a/scan', 'application/pdf', 10,
   repeat('a', 64), now()),
  ('00000000-0000-4000-8000-00000003aef2', '00000000-0000-4000-8000-0000000003ae', 'a/other', 'application/pdf', 10,
   repeat('c', 64), now()),
  ('00000000-0000-4000-8000-00000003bef1', '00000000-0000-4000-8000-0000000003be', 'b/scan', 'application/pdf', 10,
   repeat('b', 64), now());
insert into public.unsorted_file (
  id, association_id, stored_file_id, pdf_has_text_layer, pdf_is_tagged, uploaded_at, uploaded_by_id, uploaded_by_name
) values
  ('00000000-0000-4000-8000-00000003a001', '00000000-0000-4000-8000-0000000003ae', '00000000-0000-4000-8000-00000003aef1',
   false, false, now(), gen_random_uuid(), 'Dana Whitfield'),
  ('00000000-0000-4000-8000-00000003b001', '00000000-0000-4000-8000-0000000003be', '00000000-0000-4000-8000-00000003bef1',
   true, true, now(), gen_random_uuid(), 'Dana Whitfield');
insert into public.association_document (id, association_id, section, created_at) values
  ('00000000-0000-4000-8000-00000003aed1', '00000000-0000-4000-8000-0000000003ae', 'other_documents', now()),
  ('00000000-0000-4000-8000-00000003aed2', '00000000-0000-4000-8000-0000000003ae', 'other_documents', now());

grant usage on schema extensions to hoa_app;

------------------------------------------------------------------------------
-- As hoa_app, scoped to Alpha.
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000003ae', true);

select is(
  (select count(*)::int from public.unsorted_file),
  1,
  'only the scoped Association''s tray is visible'
);
select throws_ok(
  $$ insert into public.unsorted_file (id, association_id, stored_file_id, uploaded_at, uploaded_by_id, uploaded_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000003ae', '00000000-0000-4000-8000-00000003aef1',
             now(), gen_random_uuid(), 'Dana Whitfield') $$,
  '23505', null,
  'a kept file is in the tray once'
);
select throws_ok(
  $$ insert into public.unsorted_file (id, association_id, stored_file_id, pdf_has_text_layer, uploaded_at, uploaded_by_id, uploaded_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000003ae', '00000000-0000-4000-8000-00000003aef2',
             true, now(), gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', null,
  'a PDF''s check records both its text layer and its tags'
);

-- ---- Sorting (D-141) ----

select throws_ok(
  $$ insert into public.association_document_version (
       id, association_id, document_id, version, title, document_date, posted_file_id,
       posted_has_text_layer, posted_is_tagged, unsorted_file_id, added_at, added_by_id, added_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000003ae', '00000000-0000-4000-8000-00000003aed1', 1,
             'Pool rules', '2019-04-01', '00000000-0000-4000-8000-00000003aef2', true, true,
             '00000000-0000-4000-8000-00000003a001', now(), gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', 'A sorted file is the document''s posted copy or its original.',
  'a version keeps the file it was sorted from'
);
select throws_ok(
  $$ insert into public.association_document_version (
       id, association_id, document_id, version, title, document_date, posted_file_id,
       posted_has_text_layer, posted_is_tagged, unsorted_file_id, added_at, added_by_id, added_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000003ae', '00000000-0000-4000-8000-00000003aed1', 2,
             'Pool rules', '2019-04-01', '00000000-0000-4000-8000-00000003aef1', false, false,
             '00000000-0000-4000-8000-00000003a001', now(), gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', null,
  'a sorted file is a new document''s first version'
);
select lives_ok(
  $$ insert into public.association_document_version (
       id, association_id, document_id, version, title, document_date, posted_file_id,
       posted_has_text_layer, posted_is_tagged, unsorted_file_id, added_at, added_by_id, added_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000003ae', '00000000-0000-4000-8000-00000003aed1', 1,
             'Pool rules', '2019-04-01', '00000000-0000-4000-8000-00000003aef1', false, false,
             '00000000-0000-4000-8000-00000003a001', now(), gen_random_uuid(), 'Dana Whitfield') $$,
  'a file is sorted as its document''s posted copy'
);
select throws_ok(
  $$ insert into public.association_document_version (
       id, association_id, document_id, version, title, document_date, posted_file_id,
       posted_has_text_layer, posted_is_tagged, unsorted_file_id, added_at, added_by_id, added_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000003ae', '00000000-0000-4000-8000-00000003aed2', 1,
             'Pool rules again', '2019-04-01', '00000000-0000-4000-8000-00000003aef1', false, false,
             '00000000-0000-4000-8000-00000003a001', now(), gen_random_uuid(), 'Dana Whitfield') $$,
  '23505', null,
  'once'
);

-- ---- Insert-only (D-122) ----

select throws_ok(
  $$ update public.unsorted_file set uploaded_by_name = 'Changed' $$,
  '42501', null,
  'a tray file can''t be changed'
);
select throws_ok(
  $$ delete from public.unsorted_file $$,
  '42501', null,
  'or deleted'
);

select * from finish();
rollback;
