-- Database boundaries for the notice duty checklist (D-079, D-122, D-135): a
-- record is done on a date or Not done with a reason, never both; the affidavit
-- line is never ticked done; a line is recorded once, against a published
-- version, within its Association; and nothing changes or deletes a record.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(9);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000000a7', now(), 'pgtap-duties-a', false, 'Alpha HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000000b7', now(), 'pgtap-duties-b', false, 'Beta HOA', 'Lee', 'America/New_York');
insert into public.notice (id, association_id, created_at, meeting_type, meeting_kind, meeting_date, start_time, place)
values
  ('00000000-0000-4000-8000-00000000a7a1', '00000000-0000-4000-8000-0000000000a7', now(), 'board_meeting', 'regular',
   '2026-12-14', '18:30', 'Alpha Clubhouse'),
  ('00000000-0000-4000-8000-00000000a7a2', '00000000-0000-4000-8000-0000000000a7', now(), 'board_meeting', 'regular',
   '2026-12-21', '18:30', 'Alpha Clubhouse'),
  ('00000000-0000-4000-8000-00000000b7b1', '00000000-0000-4000-8000-0000000000b7', now(), 'board_meeting', 'regular',
   '2026-12-14', '18:30', 'Beta Clubhouse');
-- The first of each Association's Notices is published; Alpha's second is a draft.
insert into public.notice_version (
  id, association_id, notice_id, version, published_at, publisher_id, publisher_name, authorising_director,
  meeting_type, meeting_kind, meeting_date, start_time, time_zone, place, website_deadline, late)
values
  (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a7', '00000000-0000-4000-8000-00000000a7a1', 1, now(),
   gen_random_uuid(), 'A Manager', 'A Director', 'board_meeting', 'regular', '2026-12-14', '18:30', 'America/New_York',
   'Alpha Clubhouse', '2026-12-12 23:30+00', false),
  (gen_random_uuid(), '00000000-0000-4000-8000-0000000000b7', '00000000-0000-4000-8000-00000000b7b1', 1, now(),
   gen_random_uuid(), 'A Manager', 'A Director', 'board_meeting', 'regular', '2026-12-14', '18:30', 'America/New_York',
   'Beta Clubhouse', '2026-12-12 23:30+00', false);

grant usage on schema extensions to hoa_app;

create function pg_temp.record(notice uuid, duty text, done_on date, reason text, version smallint default 1)
  returns void language sql as $$
  insert into public.notice_duty_record (
    association_id, notice_id, duty, done_on, not_done_reason, notice_version, recorded_at, recorded_by_id,
    recorded_by_name)
  values ('00000000-0000-4000-8000-0000000000a7', notice, duty::public.notice_duty, done_on, reason, version, now(),
          gen_random_uuid(), 'A Manager')
$$;

------------------------------------------------------------------------------
-- As hoa_app, scoped to Alpha.
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000000a7', true);

select throws_ok(
  $$ select pg_temp.record('00000000-0000-4000-8000-00000000a7a1', 'board_posting', '2026-12-01', 'Forgot.') $$,
  '23514', null,
  'a line is not both done and Not done'
);
select throws_ok(
  $$ select pg_temp.record('00000000-0000-4000-8000-00000000a7a1', 'board_posting', null, null) $$,
  '23514', null,
  'a line is recorded as done or Not done'
);
select throws_ok(
  $$ select pg_temp.record('00000000-0000-4000-8000-00000000a7a1', 'affidavit', '2026-12-01', null) $$,
  '23514', null,
  'the affidavit line is met by an upload, never ticked done'
);
select throws_ok(
  $$ select pg_temp.record('00000000-0000-4000-8000-00000000a7a2', 'board_posting', '2026-12-01', null) $$,
  '23514', 'A notice duty is recorded against a published version of its Notice.',
  'a draft has no checklist'
);
select throws_ok(
  $$ select pg_temp.record('00000000-0000-4000-8000-00000000a7a1', 'board_posting', '2026-12-01', null, 2::smallint) $$,
  '23514', 'A notice duty is recorded against a published version of its Notice.',
  'a record names a version that was published'
);
select lives_ok(
  $$ select pg_temp.record('00000000-0000-4000-8000-00000000a7a1', 'board_posting', '2026-12-01', null) $$,
  'a line of a published Notice is ticked done'
);
select throws_ok(
  $$ select pg_temp.record('00000000-0000-4000-8000-00000000a7a1', 'board_posting', null, 'Forgot.') $$,
  '23505', null,
  'a line is recorded once'
);
select throws_ok(
  $$ update public.notice_duty_record set done_on = '2026-12-02' $$, '42501', null,
  'a record cannot be changed'
);
select throws_ok(
  $$ delete from public.notice_duty_record $$, '42501', null,
  'a record cannot be deleted'
);

reset role;

select * from finish();
rollback;
