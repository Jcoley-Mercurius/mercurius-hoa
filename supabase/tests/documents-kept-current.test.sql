-- Database boundaries for keeping Association documents current (D-087, D-094,
-- D-122): an amendment is filed under a base document in the articles, bylaws
-- or declaration, in its section and its Association; only an insurance policy
-- records an expiry, and each one must; a removal names its reason, applies to
-- a Published version once, and is insert-only and scoped to its Association.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(15);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000001ae', now(), 'pgtap-current-a', false, 'Alpha HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000001be', now(), 'pgtap-current-b', false, 'Beta HOA', 'Lee', 'America/New_York');
insert into public.stored_file (id, association_id, storage_key, content_type, size_bytes, sha256, stored_at) values
  ('00000000-0000-4000-8000-00000001aef1', '00000000-0000-4000-8000-0000000001ae', 'a/posted', 'application/pdf', 10,
   repeat('a', 64), now()),
  ('00000000-0000-4000-8000-00000001bef1', '00000000-0000-4000-8000-0000000001be', 'b/posted', 'application/pdf', 10,
   repeat('b', 64), now());
insert into public.association_document (id, association_id, section, created_at) values
  ('00000000-0000-4000-8000-00000001aed1', '00000000-0000-4000-8000-0000000001ae', 'articles', now()),
  ('00000000-0000-4000-8000-00000001aed2', '00000000-0000-4000-8000-0000000001ae', 'rules', now()),
  ('00000000-0000-4000-8000-00000001aed3', '00000000-0000-4000-8000-0000000001ae', 'insurance', now()),
  ('00000000-0000-4000-8000-00000001bed1', '00000000-0000-4000-8000-0000000001be', 'bylaws', now());
insert into public.association_document_version (
  id, association_id, document_id, version, title, document_date, posted_file_id, original_file_id,
  posted_has_text_layer, posted_is_tagged, added_at, added_by_id, added_by_name
) values
  ('00000000-0000-4000-8000-00000001aec1', '00000000-0000-4000-8000-0000000001ae', '00000000-0000-4000-8000-00000001aed1',
   1, 'Articles', '2004-03-15', '00000000-0000-4000-8000-00000001aef1', null, true, true, now(), gen_random_uuid(), 'Dana Whitfield'),
  ('00000000-0000-4000-8000-00000001aec2', '00000000-0000-4000-8000-0000000001ae', '00000000-0000-4000-8000-00000001aed2',
   1, 'Rules', '2024-11-16', '00000000-0000-4000-8000-00000001aef1', null, true, true, now(), gen_random_uuid(), 'Dana Whitfield');
insert into public.association_document_publication (
  document_version_id, association_id, document_id, published_at, publisher_id, publisher_name, authorising_director,
  redaction_confirmed
) values (
  '00000000-0000-4000-8000-00000001aec1', '00000000-0000-4000-8000-0000000001ae', '00000000-0000-4000-8000-00000001aed1',
  now(), gen_random_uuid(), 'Dana Whitfield', 'Ruth Alvarez', '{"Emergency contacts"}'
);

grant usage on schema extensions to hoa_app;

------------------------------------------------------------------------------
-- As hoa_app, scoped to Alpha.
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000001ae', true);

-- ---- Amendments ----

select throws_ok(
  $$ insert into public.association_document (id, association_id, section, amends_document_id, created_at)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000001ae', 'rules',
             '00000000-0000-4000-8000-00000001aed2', now()) $$,
  '23514', 'Only the articles, bylaws and declaration take amendments.',
  'the rules take no amendments'
);
select lives_ok(
  $$ insert into public.association_document (id, association_id, section, amends_document_id, created_at)
     values ('00000000-0000-4000-8000-00000001aed4', '00000000-0000-4000-8000-0000000001ae', 'articles',
             '00000000-0000-4000-8000-00000001aed1', now()) $$,
  'an amendment is filed under its base document, in its section'
);
select throws_ok(
  $$ insert into public.association_document (id, association_id, section, amends_document_id, created_at)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000001ae', 'articles',
             '00000000-0000-4000-8000-00000001aed4', now()) $$,
  '23514', 'An amendment is filed under its base document, not under another amendment.',
  'an amendment is never filed under another amendment'
);
select throws_ok(
  $$ insert into public.association_document (id, association_id, section, amends_document_id, created_at)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000001ae', 'bylaws',
             '00000000-0000-4000-8000-00000001aed1', now()) $$,
  '23514', 'An amendment is in its base document''s section.',
  'an amendment stays in its base document''s section'
);
select throws_ok(
  $$ insert into public.association_document (id, association_id, section, amends_document_id, created_at)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000001ae', 'bylaws',
             '00000000-0000-4000-8000-00000001bed1', now()) $$,
  '23503', null,
  'an amendment''s base document is in its own Association'
);

-- ---- Insurance expiry ----

select throws_ok(
  $$ insert into public.association_document_version (
       id, association_id, document_id, version, title, document_date, posted_file_id,
       posted_has_text_layer, posted_is_tagged, added_at, added_by_id, added_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000001ae', '00000000-0000-4000-8000-00000001aed3', 1,
             'General liability policy', '2025-12-06', '00000000-0000-4000-8000-00000001aef1',
             true, true, now(), gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', 'An insurance policy records when it expires.',
  'an insurance policy records its expiry'
);
select throws_ok(
  $$ insert into public.association_document_version (
       id, association_id, document_id, version, title, document_date, expires_on, posted_file_id,
       posted_has_text_layer, posted_is_tagged, added_at, added_by_id, added_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000001ae', '00000000-0000-4000-8000-00000001aed2', 2,
             'Rules', '2026-04-30', '2027-04-30', '00000000-0000-4000-8000-00000001aef1',
             true, true, now(), gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', 'Only an insurance policy has an expiry date.',
  'nothing but an insurance policy has an expiry'
);
select lives_ok(
  $$ insert into public.association_document_version (
       id, association_id, document_id, version, title, document_date, expires_on, posted_file_id,
       posted_has_text_layer, posted_is_tagged, added_at, added_by_id, added_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000001ae', '00000000-0000-4000-8000-00000001aed3', 1,
             'General liability policy', '2025-12-06', '2026-12-06', '00000000-0000-4000-8000-00000001aef1',
             true, true, now(), gen_random_uuid(), 'Dana Whitfield') $$,
  'an insurance policy is added with its expiry'
);

-- ---- Remove from Owner Area ----

select throws_ok(
  $$ insert into public.association_document_removal (
       document_version_id, association_id, document_id, removed_at, removed_by_id, removed_by_name, reason)
     values ('00000000-0000-4000-8000-00000001aec2', '00000000-0000-4000-8000-0000000001ae',
             '00000000-0000-4000-8000-00000001aed2', now(), gen_random_uuid(), 'Dana Whitfield', 'Not current.') $$,
  '23503', null,
  'only a Published version is removed'
);
select throws_ok(
  $$ insert into public.association_document_removal (
       document_version_id, association_id, document_id, removed_at, removed_by_id, removed_by_name, reason)
     values ('00000000-0000-4000-8000-00000001aec1', '00000000-0000-4000-8000-0000000001ae',
             '00000000-0000-4000-8000-00000001aed1', now(), gen_random_uuid(), 'Dana Whitfield', '  ') $$,
  '23514', null,
  'a removal names its reason'
);
select lives_ok(
  $$ insert into public.association_document_removal (
       document_version_id, association_id, document_id, removed_at, removed_by_id, removed_by_name, reason)
     values ('00000000-0000-4000-8000-00000001aec1', '00000000-0000-4000-8000-0000000001ae',
             '00000000-0000-4000-8000-00000001aed1', now(), gen_random_uuid(), 'Dana Whitfield',
             'Posted in the wrong section.') $$,
  'a Published version is removed with its reason'
);
select throws_ok(
  $$ insert into public.association_document_removal (
       document_version_id, association_id, document_id, removed_at, removed_by_id, removed_by_name, reason)
     values ('00000000-0000-4000-8000-00000001aec1', '00000000-0000-4000-8000-0000000001ae',
             '00000000-0000-4000-8000-00000001aed1', now(), gen_random_uuid(), 'Dana Whitfield', 'Again.') $$,
  '23505', null,
  'a version is removed once'
);
select throws_ok(
  $$ insert into public.association_document_removal (
       document_version_id, association_id, document_id, removed_at, removed_by_id, removed_by_name, reason)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000001be', '00000000-0000-4000-8000-00000001bed1', now(),
             gen_random_uuid(), 'Dana Whitfield', 'Not ours.') $$,
  '42501', null,
  'a removal cannot be made in another Association'
);

-- ---- Insert-only: a removal is a recorded state, never undone by deleting ----

select throws_ok(
  $$ update public.association_document_removal set reason = 'Something else' $$,
  '42501', null,
  'a removal cannot be changed'
);
select throws_ok(
  $$ delete from public.association_document_removal $$,
  '42501', null,
  'a removal cannot be deleted'
);

reset role;

select * from finish();
rollback;
