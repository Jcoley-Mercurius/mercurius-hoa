-- Database boundaries for Association documents (D-085, D-088, D-094, D-100,
-- D-122): a version's files belong to its own Association, a Publish carries
-- its publisher, director and (5)(g) confirmation and happens once per version,
-- "None as of" is only for the rules, j and k, and every table is insert-only
-- and scoped to its Association.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(14);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000000ae', now(), 'pgtap-documents-a', false, 'Alpha HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000000be', now(), 'pgtap-documents-b', false, 'Beta HOA', 'Lee', 'America/New_York');
insert into public.stored_file (id, association_id, storage_key, content_type, size_bytes, sha256, stored_at) values
  ('00000000-0000-4000-8000-00000000aef1', '00000000-0000-4000-8000-0000000000ae', 'a/posted', 'application/pdf', 10,
   repeat('a', 64), now()),
  ('00000000-0000-4000-8000-00000000bef1', '00000000-0000-4000-8000-0000000000be', 'b/posted', 'application/pdf', 10,
   repeat('b', 64), now());
insert into public.association_document (id, association_id, section, created_at) values
  ('00000000-0000-4000-8000-00000000aed1', '00000000-0000-4000-8000-0000000000ae', 'articles', now()),
  ('00000000-0000-4000-8000-00000000bed1', '00000000-0000-4000-8000-0000000000be', 'bylaws', now());
insert into public.association_document_version (
  id, association_id, document_id, version, title, document_date, posted_file_id, original_file_id,
  posted_has_text_layer, posted_is_tagged, added_at, added_by_id, added_by_name
) values (
  '00000000-0000-4000-8000-00000000bec1', '00000000-0000-4000-8000-0000000000be', '00000000-0000-4000-8000-00000000bed1',
  1, 'Beta bylaws', '2004-03-15', '00000000-0000-4000-8000-00000000bef1', null, true, true, now(), gen_random_uuid(), 'Beta Manager'
);

grant usage on schema extensions to hoa_app;

------------------------------------------------------------------------------
-- As hoa_app, scoped to Alpha.
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000000ae', true);

-- ---- Versions and their files ----

select throws_ok(
  $$ insert into public.association_document_version (
       id, association_id, document_id, version, title, document_date, posted_file_id, original_file_id,
       posted_has_text_layer, posted_is_tagged, added_at, added_by_id, added_by_name)
     values ('00000000-0000-4000-8000-00000000aec1', '00000000-0000-4000-8000-0000000000ae',
             '00000000-0000-4000-8000-00000000aed1', 1, 'Articles', '2004-03-15',
             '00000000-0000-4000-8000-00000000bef1', null, true, true, now(), gen_random_uuid(), 'Dana Whitfield') $$,
  '23503', null,
  'a posted copy is a file of its own Association'
);
select throws_ok(
  $$ insert into public.association_document_version (
       id, association_id, document_id, version, title, document_date, posted_file_id, original_file_id,
       posted_has_text_layer, posted_is_tagged, added_at, added_by_id, added_by_name)
     values ('00000000-0000-4000-8000-00000000aec1', '00000000-0000-4000-8000-0000000000ae',
             '00000000-0000-4000-8000-00000000aed1', 1, 'Articles', '2004-03-15',
             '00000000-0000-4000-8000-00000000aef1', '00000000-0000-4000-8000-00000000aef1',
             true, true, now(), gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', null,
  'the original is a different file from the posted copy'
);
select lives_ok(
  $$ insert into public.association_document_version (
       id, association_id, document_id, version, title, document_date, posted_file_id, original_file_id,
       posted_has_text_layer, posted_is_tagged, added_at, added_by_id, added_by_name)
     values ('00000000-0000-4000-8000-00000000aec1', '00000000-0000-4000-8000-0000000000ae',
             '00000000-0000-4000-8000-00000000aed1', 1, 'Articles', '2004-03-15',
             '00000000-0000-4000-8000-00000000aef1', null, false, false, now(), gen_random_uuid(), 'Dana Whitfield') $$,
  'a version is added with its posted copy and its accessibility check'
);

-- ---- Publishing ----

select throws_ok(
  $$ insert into public.association_document_publication (
       document_version_id, association_id, document_id, published_at, publisher_id, publisher_name,
       authorising_director, redaction_confirmed)
     values ('00000000-0000-4000-8000-00000000aec1', '00000000-0000-4000-8000-0000000000ae',
             '00000000-0000-4000-8000-00000000aed1', now(), gen_random_uuid(), 'Dana Whitfield', 'Ruth Alvarez', '{}') $$,
  '23514', null,
  'a Publish records the (5)(g) confirmation'
);
select throws_ok(
  $$ insert into public.association_document_publication (
       document_version_id, association_id, document_id, published_at, publisher_id, publisher_name,
       authorising_director, redaction_confirmed)
     values ('00000000-0000-4000-8000-00000000aec1', '00000000-0000-4000-8000-0000000000ae',
             '00000000-0000-4000-8000-00000000aed1', now(), gen_random_uuid(), 'Dana Whitfield', ' ',
             '{"Emergency contacts"}') $$,
  '23514', null,
  'a Publish names its authorising director'
);
select lives_ok(
  $$ insert into public.association_document_publication (
       document_version_id, association_id, document_id, published_at, publisher_id, publisher_name,
       authorising_director, redaction_confirmed)
     values ('00000000-0000-4000-8000-00000000aec1', '00000000-0000-4000-8000-0000000000ae',
             '00000000-0000-4000-8000-00000000aed1', now(), gen_random_uuid(), 'Dana Whitfield', 'Ruth Alvarez',
             '{"Emergency contacts"}') $$,
  'a version is Published with its publisher, director and confirmation'
);
select throws_ok(
  $$ insert into public.association_document_publication (
       document_version_id, association_id, document_id, published_at, publisher_id, publisher_name,
       authorising_director, redaction_confirmed)
     values ('00000000-0000-4000-8000-00000000aec1', '00000000-0000-4000-8000-0000000000ae',
             '00000000-0000-4000-8000-00000000aed1', now(), gen_random_uuid(), 'Dana Whitfield', 'Ruth Alvarez',
             '{"Emergency contacts"}') $$,
  '23505', null,
  'a version is Published once'
);

-- ---- None as of ----

select throws_ok(
  $$ insert into public.association_document_none (
       id, association_id, section, none_as_of, confirmed_at, confirmed_by_id, confirmed_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000ae', 'bylaws', current_date, now(),
             gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', null,
  'only the rules, j and k can be confirmed as none'
);
select lives_ok(
  $$ insert into public.association_document_none (
       id, association_id, section, none_as_of, confirmed_at, confirmed_by_id, confirmed_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000ae', 'conflict_documents', current_date, now(),
             gen_random_uuid(), 'Dana Whitfield') $$,
  'k is confirmed as none'
);

-- ---- Scope ----

select results_eq(
  $$ select title from public.association_document_version $$,
  $$ values ('Articles') $$,
  'only the scoped Association''s documents are visible'
);
select throws_ok(
  $$ insert into public.association_document (id, association_id, section, created_at)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000be', 'rules', now()) $$,
  '42501', null,
  'a document cannot be added to another Association'
);

-- ---- Insert-only ----

select throws_ok(
  $$ update public.association_document_version set title = 'Something else' $$,
  '42501', null,
  'a version cannot be changed'
);
select throws_ok(
  $$ delete from public.association_document_publication $$,
  '42501', null,
  'a Publish cannot be deleted'
);
select throws_ok(
  $$ update public.association_document_none set none_as_of = current_date - 1 $$,
  '42501', null,
  'a None confirmation cannot be changed'
);

reset role;

select * from finish();
rollback;
