-- Database boundaries for the records retention rules (D-090, D-122): every
-- version of the rules records the director confirming the Board's adoption,
-- and nothing else records one; the section holds one document; a version made
-- from a saved draft is an adopted one, from a draft in its Association; saved
-- drafts are never blank, insert-only and scoped to their Association.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(12);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000003ae', now(), 'pgtap-retention-a', false, 'Alpha HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000003be', now(), 'pgtap-retention-b', false, 'Beta HOA', 'Lee', 'America/New_York');
insert into public.stored_file (id, association_id, storage_key, content_type, size_bytes, sha256, stored_at) values
  ('00000000-0000-4000-8000-00000003aef1', '00000000-0000-4000-8000-0000000003ae', 'a/posted', 'application/pdf', 10,
   repeat('a', 64), now());
insert into public.association_document (id, association_id, section, created_at) values
  ('00000000-0000-4000-8000-00000003aed1', '00000000-0000-4000-8000-0000000003ae', 'retention_rules', now()),
  ('00000000-0000-4000-8000-00000003aed2', '00000000-0000-4000-8000-0000000003ae', 'rules', now());
insert into public.retention_rules_draft (id, association_id, body, saved_at, saved_by_id, saved_by_name) values
  ('00000000-0000-4000-8000-00000003be01', '00000000-0000-4000-8000-0000000003be', 'Beta''s rules.', now(),
   gen_random_uuid(), 'Dana Whitfield');

grant usage on schema extensions to hoa_app;

------------------------------------------------------------------------------
-- As hoa_app, scoped to Alpha.
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000003ae', true);

-- ---- Saved drafts ----

select throws_ok(
  $$ insert into public.retention_rules_draft (id, association_id, body, saved_at, saved_by_id, saved_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000003ae', '  ', now(), gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', null,
  'a saved draft is never blank'
);
select lives_ok(
  $$ insert into public.retention_rules_draft (id, association_id, body, saved_at, saved_by_id, saved_by_name)
     values ('00000000-0000-4000-8000-00000003ae01', '00000000-0000-4000-8000-0000000003ae', 'Alpha''s rules.', now(),
             gen_random_uuid(), 'Dana Whitfield') $$,
  'a draft is saved'
);
select throws_ok(
  $$ insert into public.retention_rules_draft (id, association_id, body, saved_at, saved_by_id, saved_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000003be', 'Not Alpha''s.', now(), gen_random_uuid(), 'Dana Whitfield') $$,
  '42501', null,
  'a draft is saved only for the Association in scope'
);
select is(
  (select count(*)::int from public.retention_rules_draft),
  1,
  'another Association''s drafts are out of sight'
);

-- ---- The Board's adoption on every version of the rules ----

select throws_ok(
  $$ insert into public.association_document_version (
       id, association_id, document_id, version, title, document_date, posted_file_id,
       posted_has_text_layer, posted_is_tagged, added_at, added_by_id, added_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000003ae', '00000000-0000-4000-8000-00000003aed1', 1,
             'Records retention rules', '2026-11-10', '00000000-0000-4000-8000-00000003aef1', true, true, now(),
             gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', 'Retention rules record the Board''s adoption date and the director confirming it.',
  'rules without the adoption can''t be added, so can''t be published'
);
select throws_ok(
  $$ insert into public.association_document_version (
       id, association_id, document_id, version, title, document_date, posted_file_id,
       posted_has_text_layer, posted_is_tagged, added_at, added_by_id, added_by_name, adoption_director)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000003ae', '00000000-0000-4000-8000-00000003aed2', 1,
             'Rules', '2026-11-10', '00000000-0000-4000-8000-00000003aef1', true, true, now(),
             gen_random_uuid(), 'Dana Whitfield', 'Ruth Alvarez') $$,
  '23514', 'Only the retention rules record the Board''s adoption.',
  'nothing else records an adoption'
);
select throws_ok(
  $$ insert into public.association_document_version (
       id, association_id, document_id, version, title, document_date, posted_file_id,
       posted_has_text_layer, posted_is_tagged, added_at, added_by_id, added_by_name, adoption_director)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000003ae', '00000000-0000-4000-8000-00000003aed1', 1,
             'Records retention rules', '2026-11-10', '00000000-0000-4000-8000-00000003aef1', true, true, now(),
             gen_random_uuid(), 'Dana Whitfield', '  ') $$,
  '23514', null,
  'the director is never blank'
);
select throws_ok(
  $$ insert into public.association_document_version (
       id, association_id, document_id, version, title, document_date, posted_file_id,
       posted_has_text_layer, posted_is_tagged, added_at, added_by_id, added_by_name, adoption_director,
       retention_rules_draft_id)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000003ae', '00000000-0000-4000-8000-00000003aed1', 1,
             'Records retention rules', '2026-11-10', '00000000-0000-4000-8000-00000003aef1', true, true, now(),
             gen_random_uuid(), 'Dana Whitfield', 'Ruth Alvarez', '00000000-0000-4000-8000-00000003be01') $$,
  '23503', null,
  'a version is made only from a draft of its own Association'
);
select lives_ok(
  $$ insert into public.association_document_version (
       id, association_id, document_id, version, title, document_date, posted_file_id,
       posted_has_text_layer, posted_is_tagged, added_at, added_by_id, added_by_name, adoption_director,
       retention_rules_draft_id)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000003ae', '00000000-0000-4000-8000-00000003aed1', 1,
             'Records retention rules', '2026-11-10', '00000000-0000-4000-8000-00000003aef1', true, true, now(),
             gen_random_uuid(), 'Dana Whitfield', 'Ruth Alvarez', '00000000-0000-4000-8000-00000003ae01') $$,
  'adopted rules made from the saved draft are added'
);

-- ---- One document of rules ----

select throws_ok(
  $$ insert into public.association_document (id, association_id, section, created_at)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000003ae', 'retention_rules', now()) $$,
  '23505', null,
  'the section holds one document'
);

-- ---- Insert-only (D-122) ----

select throws_ok(
  $$ update public.retention_rules_draft set body = 'Changed' $$,
  '42501', null,
  'a saved draft can''t be changed'
);
select throws_ok(
  $$ delete from public.retention_rules_draft $$,
  '42501', null,
  'a saved draft can''t be deleted'
);

select * from finish();
rollback;
