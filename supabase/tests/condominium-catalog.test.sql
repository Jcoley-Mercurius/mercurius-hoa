-- Database boundaries for each chapter's document catalog (D-266): a new
-- document goes only into a section of its Association's catalog, and having
-- nothing to post is "None as of" for Chapter 720 and "None exists" or "Not
-- applicable", with a reason, for a condominium's k, l, o, p and q.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(14);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone, governing_chapter) values
  ('00000000-0000-4000-8000-0000000007a0', now(), 'pgtap-catalog-hoa', false, 'Alpha HOA', 'Lee', 'America/New_York', '720'),
  ('00000000-0000-4000-8000-0000000007b0', now(), 'pgtap-catalog-condo', false, 'Beta Condominium', 'Lee', 'America/New_York', '718');

grant usage on schema extensions to hoa_app;

------------------------------------------------------------------------------
-- As hoa_app, scoped to the condominium.
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000007b0', true);

-- ---- The catalog ----

select lives_ok(
  $$ insert into public.association_document (id, association_id, section, created_at)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000007b0', 'reserve_study', now()) $$,
  'a condominium files its structural integrity reserve study'
);
select lives_ok(
  $$ insert into public.association_document (id, association_id, section, created_at)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000007b0', 'other_bid_summaries', now()) $$,
  'a condominium files a bid summary'
);
select throws_ok(
  $$ insert into public.association_document (id, association_id, section, created_at)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000007b0', 'insurance', now()) $$,
  '23514', 'That section isn''t in the Association''s document catalog.',
  'a condominium has no insurance section'
);
select throws_ok(
  $$ insert into public.association_document (id, association_id, section, created_at)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000007b0', 'retention_rules', now()) $$,
  '23514', 'That section isn''t in the Association''s document catalog.',
  'a condominium has no records retention rules section'
);

-- ---- None exists or Not applicable ----

select lives_ok(
  $$ insert into public.association_document_none (
       id, association_id, section, none_as_of, answer, reason, confirmed_at, confirmed_by_id, confirmed_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000007b0', 'building_permits', current_date,
             'not_applicable', 'No construction since turnover.', now(), gen_random_uuid(), 'Dana Whitfield') $$,
  'q is answered Not applicable, with a reason'
);
select lives_ok(
  $$ insert into public.association_document_none (
       id, association_id, section, none_as_of, answer, reason, confirmed_at, confirmed_by_id, confirmed_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000007b0', 'inspection_reports', current_date,
             'none_exists', 'None yet due.', now(), gen_random_uuid(), 'Dana Whitfield') $$,
  'o is answered None exists, with a reason'
);
select throws_ok(
  $$ insert into public.association_document_none (
       id, association_id, section, none_as_of, answer, reason, confirmed_at, confirmed_by_id, confirmed_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000007b0', 'reserve_study', current_date,
             'none_exists', null, now(), gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', null,
  'None exists needs a reason'
);
select throws_ok(
  $$ insert into public.association_document_none (
       id, association_id, section, none_as_of, answer, reason, confirmed_at, confirmed_by_id, confirmed_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000007b0', 'reserve_study', current_date,
             'none_exists', '   ', now(), gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', null,
  'a blank reason is no reason'
);
select throws_ok(
  $$ insert into public.association_document_none (
       id, association_id, section, none_as_of, answer, reason, confirmed_at, confirmed_by_id, confirmed_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000007b0', 'rules', current_date,
             'none_exists', 'No rules adopted.', now(), gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', null,
  'a condominium''s rules cannot be None'
);
select throws_ok(
  $$ insert into public.association_document_none (
       id, association_id, section, none_as_of, confirmed_at, confirmed_by_id, confirmed_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000007b0', 'conflict_documents', current_date,
             now(), gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', null,
  'a condominium does not confirm None as of'
);

-- ---- Chapter 720, as before ----

select set_config('app.association_id', '00000000-0000-4000-8000-0000000007a0', true);

select throws_ok(
  $$ insert into public.association_document (id, association_id, section, created_at)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000007a0', 'minutes', now()) $$,
  '23514', 'That section isn''t in the Association''s document catalog.',
  'a Chapter 720 Association has no minutes section'
);
select lives_ok(
  $$ insert into public.association_document_none (
       id, association_id, section, none_as_of, confirmed_at, confirmed_by_id, confirmed_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000007a0', 'rules', current_date,
             now(), gen_random_uuid(), 'Dana Whitfield') $$,
  'a Chapter 720 Association confirms its rules None as of'
);
select throws_ok(
  $$ insert into public.association_document_none (
       id, association_id, section, none_as_of, answer, reason, confirmed_at, confirmed_by_id, confirmed_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000007a0', 'conflict_documents', current_date,
             'none_exists', 'No conflicts.', now(), gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', null,
  'a Chapter 720 Association does not answer None exists'
);
select throws_ok(
  $$ insert into public.association_document_none (
       id, association_id, section, none_as_of, reason, confirmed_at, confirmed_by_id, confirmed_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000007a0', 'rules', current_date,
             'No rules.', now(), gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', null,
  'None as of takes no reason'
);

reset role;

select * from finish();
rollback;
