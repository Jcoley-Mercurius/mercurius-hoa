-- Database boundaries for a condominium's Notices (D-264, D-273 to D-275;
-- § 718.112(2)(c)–(e), § 718.111(12)(g)2.r): the Proposed annual budget flag
-- and the Owner questions item are a condominium's only, and a condominium's
-- notice affidavit, Board Meetings included, names the Association document it
-- was Published as. A Chapter 720 affidavit stays a Members' Meeting's, never
-- Published.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(9);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone, governing_chapter) values
  ('00000000-0000-4000-8000-0000000008a0', now(), 'pgtap-notices-hoa', false, 'Alpha HOA', 'Lee', 'America/New_York', '720'),
  ('00000000-0000-4000-8000-0000000008b0', now(), 'pgtap-notices-condo', false, 'Beta Condominium', 'Lee', 'America/New_York', '718');

insert into public.notice (id, association_id, created_at, meeting_type, meeting_kind, meeting_date, start_time, place)
values
  ('00000000-0000-4000-8000-0000000008a1', '00000000-0000-4000-8000-0000000008a0', now(), 'members_meeting', 'annual',
   '2026-12-14', '19:00', 'Alpha Clubhouse'),
  ('00000000-0000-4000-8000-0000000008a2', '00000000-0000-4000-8000-0000000008a0', now(), 'board_meeting', 'regular',
   '2026-12-14', '19:00', 'Alpha Clubhouse'),
  ('00000000-0000-4000-8000-0000000008b2', '00000000-0000-4000-8000-0000000008b0', now(), 'board_meeting', 'regular',
   '2026-12-14', '19:00', 'Beta Clubhouse');

insert into public.stored_file (id, association_id, storage_key, content_type, size_bytes, sha256, stored_at) values
  ('00000000-0000-4000-8000-0000000008af', '00000000-0000-4000-8000-0000000008a0', 'pgtap/8af', 'application/pdf', 10,
   repeat('0', 64), now()),
  ('00000000-0000-4000-8000-0000000008bf', '00000000-0000-4000-8000-0000000008b0', 'pgtap/8bf', 'application/pdf', 10,
   repeat('0', 64), now());

insert into public.association_document (id, association_id, section, created_at) values
  ('00000000-0000-4000-8000-0000000008bd', '00000000-0000-4000-8000-0000000008b0', 'affidavits', now());

grant usage on schema extensions to hoa_app;

------------------------------------------------------------------------------
-- The condominium
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000008b0', true);

select lives_ok(
  $$ insert into public.agenda_item (id, association_id, notice_id, created_at, position, title, proposed_budget)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000008b0', '00000000-0000-4000-8000-0000000008b2', now(), 1,
             'Adopt the budget', true) $$,
  'a condominium flags a proposed annual budget'
);
select lives_ok(
  $$ insert into public.agenda_item (id, association_id, notice_id, created_at, position, title, kind)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000008b0', '00000000-0000-4000-8000-0000000008b2', now(), 2,
             'Unit Owners'' questions', 'owner_questions') $$,
  'a condominium adds an Owner questions item'
);
select throws_ok(
  $$ insert into public.notice_affidavit (id, association_id, notice_id, version, file_id, uploaded_at, uploader_id, uploader_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000008b0', '00000000-0000-4000-8000-0000000008b2', 1,
             '00000000-0000-4000-8000-0000000008bf', now(), gen_random_uuid(), 'A Manager') $$,
  '23514', 'A condominium''s affidavit is Published under Affidavits.',
  'a condominium''s affidavit names its Published document'
);
select lives_ok(
  $$ insert into public.notice_affidavit (id, association_id, notice_id, version, file_id, uploaded_at, uploader_id,
                                          uploader_name, association_document_id)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000008b0', '00000000-0000-4000-8000-0000000008b2', 1,
             '00000000-0000-4000-8000-0000000008bf', now(), gen_random_uuid(), 'A Manager',
             '00000000-0000-4000-8000-0000000008bd') $$,
  'a condominium keeps a Board Meeting''s affidavit, Published under Affidavits'
);

------------------------------------------------------------------------------
-- The Chapter 720 Association
------------------------------------------------------------------------------

select set_config('app.association_id', '00000000-0000-4000-8000-0000000008a0', true);

select throws_ok(
  $$ insert into public.agenda_item (id, association_id, notice_id, created_at, position, title, proposed_budget)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000008a0', '00000000-0000-4000-8000-0000000008a2', now(), 1,
             'Budget', true) $$,
  '23514', 'The Proposed annual budget flag and the Owner questions item are a condominium''s.',
  'a Chapter 720 item takes no budget flag'
);
select throws_ok(
  $$ insert into public.agenda_item (id, association_id, notice_id, created_at, position, title, kind)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000008a0', '00000000-0000-4000-8000-0000000008a2', now(), 1,
             'Questions', 'owner_questions') $$,
  '23514', 'The Proposed annual budget flag and the Owner questions item are a condominium''s.',
  'a Chapter 720 agenda has no Owner questions item'
);
select throws_ok(
  $$ insert into public.notice_affidavit (id, association_id, notice_id, version, file_id, uploaded_at, uploader_id, uploader_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000008a0', '00000000-0000-4000-8000-0000000008a2', 1,
             '00000000-0000-4000-8000-0000000008af', now(), gen_random_uuid(), 'A Manager') $$,
  '23514', 'Only a Members'' Meeting Notice has an affidavit.',
  'a Chapter 720 Board Meeting still has no affidavit'
);
select lives_ok(
  $$ insert into public.notice_affidavit (id, association_id, notice_id, version, file_id, uploaded_at, uploader_id, uploader_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000008a0', '00000000-0000-4000-8000-0000000008a1', 1,
             '00000000-0000-4000-8000-0000000008af', now(), gen_random_uuid(), 'A Manager') $$,
  'a Chapter 720 Members'' Meeting keeps its affidavit, unpublished'
);
select throws_ok(
  $$ insert into public.notice_affidavit (id, association_id, notice_id, version, file_id, uploaded_at, uploader_id,
                                          uploader_name, association_document_id)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000008a0', '00000000-0000-4000-8000-0000000008a1', 2,
             '00000000-0000-4000-8000-0000000008af', now(), gen_random_uuid(), 'A Manager',
             '00000000-0000-4000-8000-0000000008bd') $$,
  '23514', 'A Chapter 720 affidavit is never Published.',
  'a Chapter 720 affidavit is never Published'
);

reset role;

select * from finish();
rollback;
