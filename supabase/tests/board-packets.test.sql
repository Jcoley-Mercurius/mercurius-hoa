-- Database boundaries for Board Packets (D-054, D-055, D-122, L-21): a version
-- prints a published version of its own Board Meeting Notice, is insert-only,
-- and stays with its Association.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(9);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000000e8', now(), 'pgtap-packets-a', false, 'Alpha HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000000f8', now(), 'pgtap-packets-b', false, 'Beta HOA', 'Lee', 'America/New_York');
insert into public.notice (id, association_id, created_at, meeting_type, meeting_kind, meeting_date, start_time, place) values
  ('00000000-0000-4000-8000-00000000e8a1', '00000000-0000-4000-8000-0000000000e8', now(), 'board_meeting', 'regular',
   '2026-12-14', '18:30', 'Alpha Clubhouse'),
  ('00000000-0000-4000-8000-00000000e8a2', '00000000-0000-4000-8000-0000000000e8', now(), 'members_meeting', 'annual',
   '2027-01-20', '19:00', 'Alpha Clubhouse');
insert into public.notice_version (
  id, association_id, notice_id, version, published_at, publisher_id, publisher_name, authorising_director,
  meeting_type, meeting_kind, meeting_date, start_time, time_zone, place, website_deadline, late) values
  ('00000000-0000-4000-8000-00000000e8b1', '00000000-0000-4000-8000-0000000000e8', '00000000-0000-4000-8000-00000000e8a1',
   1, now(), gen_random_uuid(), 'A Manager', 'A Director', 'board_meeting', 'regular', '2026-12-14', '18:30',
   'America/New_York', 'Alpha Clubhouse', now() + interval '1 day', false),
  ('00000000-0000-4000-8000-00000000e8b2', '00000000-0000-4000-8000-0000000000e8', '00000000-0000-4000-8000-00000000e8a2',
   1, now(), gen_random_uuid(), 'A Manager', 'A Director', 'members_meeting', 'annual', '2027-01-20', '19:00',
   'America/New_York', 'Alpha Clubhouse', now() + interval '1 day', false);
insert into public.stored_file (id, association_id, storage_key, content_type, size_bytes, sha256, stored_at) values
  ('00000000-0000-4000-8000-00000000e8f1', '00000000-0000-4000-8000-0000000000e8', 'pgtap/packet-a', 'application/pdf',
   10, repeat('e', 64), now());

grant usage on schema extensions to hoa_app;

create function pg_temp.packet(notice uuid, notice_version uuid, version integer) returns void language sql as $$
  insert into public.board_packet_version
    (id, association_id, notice_id, version, notice_version_id, file_id, page_count, produced_at, producer_id, producer_name)
  values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000e8', notice, version, notice_version,
          '00000000-0000-4000-8000-00000000e8f1', 3, now(), gen_random_uuid(), 'A Manager')
$$;
grant execute on function pg_temp.packet(uuid, uuid, integer) to hoa_app;

------------------------------------------------------------------------------
-- As hoa_app, scoped to Alpha.
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000000e8', true);

select lives_ok(
  $$ select pg_temp.packet('00000000-0000-4000-8000-00000000e8a1', '00000000-0000-4000-8000-00000000e8b1', 1) $$,
  'a Board Meeting''s packet prints a published version of its Notice'
);
select throws_ok(
  $$ select pg_temp.packet('00000000-0000-4000-8000-00000000e8a2', '00000000-0000-4000-8000-00000000e8b2', 1) $$,
  '23514', 'A Board Packet prints a published version of its own Board Meeting Notice.',
  'a Members'' Meeting has no Board Packet'
);
select throws_ok(
  $$ select pg_temp.packet('00000000-0000-4000-8000-00000000e8a1', '00000000-0000-4000-8000-00000000e8b2', 2) $$,
  '23514', 'A Board Packet prints a published version of its own Board Meeting Notice.',
  'a packet never prints another Notice''s version'
);
select throws_ok(
  $$ select pg_temp.packet('00000000-0000-4000-8000-00000000e8a1', '00000000-0000-4000-8000-00000000e8b1', 1) $$,
  '23505', null,
  'each version number is used once for a Notice'
);
select throws_ok(
  $$ update public.board_packet_version set page_count = 4 $$, '42501', null,
  'a produced version is never rewritten'
);
select throws_ok(
  $$ delete from public.board_packet_version $$, '42501', null,
  'a produced version is never deleted'
);
select results_eq(
  $$ select count(*)::int from public.board_packet_version $$,
  $$ values (1) $$,
  'Alpha sees its packet'
);

------------------------------------------------------------------------------
-- As hoa_app, scoped to Beta.
------------------------------------------------------------------------------

select set_config('app.association_id', '00000000-0000-4000-8000-0000000000f8', true);
select results_eq(
  $$ select count(*)::int from public.board_packet_version $$,
  $$ values (0) $$,
  'another Association''s packets are not visible'
);
-- Refused either way: from Beta the trigger can't see Alpha's Notice, and the policy refuses Alpha's rows.
select throws_ok(
  $$ select pg_temp.packet('00000000-0000-4000-8000-00000000e8a1', '00000000-0000-4000-8000-00000000e8b1', 2) $$,
  null, null,
  'a packet can''t be written into another Association'
);

select * from finish();
rollback;
