-- Database boundaries for Members' Meeting Notices (D-075, D-077, D-079, D-092,
-- D-122; § 720.306(4), (5), (7)): a special meeting's published versions carry
-- their purposes, an adjourned one names its original and an announced one has
-- no deadline, and the affidavit is an insert-only record of a Members'
-- Meeting's Notice, kept with its Association.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(12);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000000a5', now(), 'pgtap-members-a', false, 'Alpha HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000000b5', now(), 'pgtap-members-b', false, 'Beta HOA', 'Lee', 'America/New_York');
insert into public.notice (id, association_id, created_at, meeting_type, meeting_kind, meeting_date, start_time, place)
values
  ('00000000-0000-4000-8000-00000000a5a1', '00000000-0000-4000-8000-0000000000a5', now(), 'members_meeting', 'annual',
   '2026-12-14', '19:00', 'Alpha Clubhouse'),
  ('00000000-0000-4000-8000-00000000a5a2', '00000000-0000-4000-8000-0000000000a5', now(), 'board_meeting', 'regular',
   '2026-12-14', '18:30', 'Alpha Clubhouse'),
  ('00000000-0000-4000-8000-00000000b5b1', '00000000-0000-4000-8000-0000000000b5', now(), 'members_meeting', 'annual',
   '2026-12-14', '19:00', 'Beta Clubhouse');
insert into public.stored_file (id, association_id, storage_key, content_type, size_bytes, sha256, stored_at) values
  ('00000000-0000-4000-8000-00000000a5f1', '00000000-0000-4000-8000-0000000000a5', 'pgtap/a5f1', 'application/pdf', 10,
   repeat('0', 64), now()),
  ('00000000-0000-4000-8000-00000000b5f1', '00000000-0000-4000-8000-0000000000b5', 'pgtap/b5f1', 'application/pdf', 10,
   repeat('0', 64), now());

grant usage on schema extensions to hoa_app;

------------------------------------------------------------------------------
-- As hoa_app, scoped to Alpha.
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000000a5', true);

-- The working copy
select throws_ok(
  $$ update public.notice set purposes = 'To elect a director.' where id = '00000000-0000-4000-8000-00000000a5a1' $$,
  '23514', null,
  'only a special meeting has purposes'
);
select lives_ok(
  $$ update public.notice set meeting_kind = 'special', purposes = 'To elect a director.'
     where id = '00000000-0000-4000-8000-00000000a5a1' $$,
  'a special meeting states its purposes'
);
select throws_ok(
  $$ update public.notice set announced_before_adjournment = true where id = '00000000-0000-4000-8000-00000000a5a1' $$,
  '23514', null,
  'only an adjourned meeting is announced before adjournment'
);

-- Published versions
create function pg_temp.publish(kind text, purposes text, original uuid, announced boolean, deadline timestamptz)
  returns void language sql as $$
  insert into public.notice_version (
    id, association_id, notice_id, version, published_at, publisher_id, publisher_name, authorising_director,
    meeting_type, meeting_kind, meeting_date, start_time, time_zone, place, purposes, adjourned_from_notice_id,
    announced_before_adjournment, website_deadline, late)
  values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a5', '00000000-0000-4000-8000-00000000a5a1', 1, now(),
          gen_random_uuid(), 'A Manager', 'A Director', 'members_meeting', kind::public.meeting_kind, '2026-12-14',
          '19:00', 'America/New_York', 'Alpha Clubhouse', purposes, original, announced, deadline, false)
$$;
select throws_ok(
  $$ select pg_temp.publish('special', null, null, false, '2026-12-01 00:00+00') $$,
  '23514', null,
  'a special meeting is never published without its purposes'
);
select throws_ok(
  $$ select pg_temp.publish('adjourned', null, null, false, '2026-12-13 00:00+00') $$,
  '23514', null,
  'an adjourned meeting is never published without its original'
);
select throws_ok(
  $$ select pg_temp.publish('adjourned', null, '00000000-0000-4000-8000-00000000b5b1', false, '2026-12-13 00:00+00') $$,
  '23503', null,
  'an adjourned meeting continues a meeting of its own Association'
);
select throws_ok(
  $$ select pg_temp.publish('adjourned', null, '00000000-0000-4000-8000-00000000a5a2', true, '2026-12-13 00:00+00') $$,
  '23514', null,
  'an announced adjourned meeting has no deadline'
);

-- The affidavit
select lives_ok(
  $$ insert into public.notice_affidavit (id, association_id, notice_id, version, file_id, uploaded_at, uploader_id, uploader_name)
     values ('00000000-0000-4000-8000-00000000a5d1', '00000000-0000-4000-8000-0000000000a5',
             '00000000-0000-4000-8000-00000000a5a1', 1, '00000000-0000-4000-8000-00000000a5f1', now(), gen_random_uuid(),
             'A Manager') $$,
  'a Members'' Meeting Notice keeps its affidavit'
);
select throws_ok(
  $$ insert into public.notice_affidavit (id, association_id, notice_id, version, file_id, uploaded_at, uploader_id, uploader_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a5', '00000000-0000-4000-8000-00000000a5a2', 1,
             '00000000-0000-4000-8000-00000000a5f1', now(), gen_random_uuid(), 'A Manager') $$,
  '23514', 'Only a Members'' Meeting Notice has an affidavit.',
  'a Board Meeting Notice has no affidavit'
);
select throws_ok(
  $$ insert into public.notice_affidavit (id, association_id, notice_id, version, file_id, uploaded_at, uploader_id, uploader_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000b5', '00000000-0000-4000-8000-00000000b5b1', 1,
             '00000000-0000-4000-8000-00000000b5f1', now(), gen_random_uuid(), 'A Manager') $$,
  -- Refused before the scope check: the other Association's Notice can't even be seen.
  '23514', 'Only a Members'' Meeting Notice has an affidavit.',
  'an affidavit cannot be written for another Association'
);
select throws_ok(
  $$ update public.notice_affidavit set version = 2 where id = '00000000-0000-4000-8000-00000000a5d1' $$,
  '42501', null,
  'an affidavit cannot be changed'
);
select throws_ok(
  $$ delete from public.notice_affidavit $$, '42501', null,
  'an affidavit cannot be deleted'
);

reset role;

select * from finish();
rollback;
