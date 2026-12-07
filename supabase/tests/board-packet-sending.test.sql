-- Database boundaries for sending Board Packets (D-055, D-122, D-127): downloads,
-- share links, turning a link off and each open are insert-only and stay with
-- their Association; a link keeps only a SHA-256 hex hash of its token; and the
-- hash alone names the link's Association, for the viewer, which has no login.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(14);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000000e9', now(), 'pgtap-sending-a', false, 'Alpha HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000000f9', now(), 'pgtap-sending-b', false, 'Beta HOA', 'Lee', 'America/New_York');
insert into public.notice (id, association_id, created_at, meeting_type, meeting_kind, meeting_date, start_time, place) values
  ('00000000-0000-4000-8000-00000000e9a1', '00000000-0000-4000-8000-0000000000e9', now(), 'board_meeting', 'regular',
   '2026-12-14', '18:30', 'Alpha Clubhouse');
insert into public.notice_version (
  id, association_id, notice_id, version, published_at, publisher_id, publisher_name, authorising_director,
  meeting_type, meeting_kind, meeting_date, start_time, time_zone, place, website_deadline, late) values
  ('00000000-0000-4000-8000-00000000e9b1', '00000000-0000-4000-8000-0000000000e9', '00000000-0000-4000-8000-00000000e9a1',
   1, now(), gen_random_uuid(), 'A Manager', 'A Director', 'board_meeting', 'regular', '2026-12-14', '18:30',
   'America/New_York', 'Alpha Clubhouse', now() + interval '1 day', false);
insert into public.stored_file (id, association_id, storage_key, content_type, size_bytes, sha256, stored_at) values
  ('00000000-0000-4000-8000-00000000e9f1', '00000000-0000-4000-8000-0000000000e9', 'pgtap/sending-a', 'application/pdf',
   10, repeat('e', 64), now());
insert into public.board_packet_version
  (id, association_id, notice_id, version, notice_version_id, file_id, page_count, produced_at, producer_id, producer_name)
values ('00000000-0000-4000-8000-00000000e9c1', '00000000-0000-4000-8000-0000000000e9', '00000000-0000-4000-8000-00000000e9a1',
        1, '00000000-0000-4000-8000-00000000e9b1', '00000000-0000-4000-8000-00000000e9f1', 3, now(), gen_random_uuid(), 'A Manager');

grant usage on schema extensions to hoa_app;

create function pg_temp.share_link(id uuid, token_hash text) returns void language sql as $$
  insert into public.board_packet_share_link
    (id, association_id, board_packet_version_id, token_hash, expiry, expires_on, created_at, creator_id, creator_name)
  values (id, '00000000-0000-4000-8000-0000000000e9', '00000000-0000-4000-8000-00000000e9c1', token_hash,
          'seven_days_after', '2026-12-21', now(), gen_random_uuid(), 'A Manager')
$$;
grant execute on function pg_temp.share_link(uuid, text) to hoa_app;

------------------------------------------------------------------------------
-- As hoa_app, scoped to Alpha.
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000000e9', true);

select lives_ok(
  $$ select pg_temp.share_link('00000000-0000-4000-8000-00000000e9d1', repeat('a', 64)) $$,
  'a share link keeps a SHA-256 hex hash'
);
select throws_ok(
  $$ select pg_temp.share_link(gen_random_uuid(), 'AAAAAAAAAAAAAAAAAAAAAA') $$,
  '23514', null,
  'a share link never keeps the token itself'
);
select throws_ok(
  $$ select pg_temp.share_link(gen_random_uuid(), repeat('a', 64)) $$,
  '23505', null,
  'each token hash names one link'
);
select lives_ok(
  $$ insert into public.board_packet_share_open (association_id, share_link_id, opened_at)
     values ('00000000-0000-4000-8000-0000000000e9', '00000000-0000-4000-8000-00000000e9d1', now()) $$,
  'an open is counted'
);
select lives_ok(
  $$ insert into public.board_packet_share_link_off (share_link_id, association_id, turned_off_at, turned_off_by_id, turned_off_by_name)
     values ('00000000-0000-4000-8000-00000000e9d1', '00000000-0000-4000-8000-0000000000e9', now(), gen_random_uuid(), 'A Manager') $$,
  'a link is turned off'
);
select throws_ok(
  $$ insert into public.board_packet_share_link_off (share_link_id, association_id, turned_off_at, turned_off_by_id, turned_off_by_name)
     values ('00000000-0000-4000-8000-00000000e9d1', '00000000-0000-4000-8000-0000000000e9', now(), gen_random_uuid(), 'A Manager') $$,
  '23505', null,
  'a link is turned off once'
);
select lives_ok(
  $$ insert into public.board_packet_download (id, association_id, board_packet_version_id, downloaded_at, downloader_id, downloader_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000e9', '00000000-0000-4000-8000-00000000e9c1', now(), gen_random_uuid(), 'A Manager') $$,
  'a download is recorded'
);
select throws_ok(
  $$ update public.board_packet_share_link set expires_on = '2027-12-31' $$, '42501', null,
  'a link''s expiry is never rewritten'
);
select throws_ok(
  $$ delete from public.board_packet_share_link_off $$, '42501', null,
  'a link turned off is never turned back on'
);
select throws_ok(
  $$ delete from public.board_packet_share_open $$, '42501', null,
  'opens are never uncounted'
);
select throws_ok(
  $$ update public.board_packet_download set downloader_name = 'Someone else' $$, '42501', null,
  'a download is never rewritten'
);

------------------------------------------------------------------------------
-- As hoa_app, scoped to no Association: the viewer before it knows whose link it is.
------------------------------------------------------------------------------

select set_config('app.association_id', '', true);
select results_eq(
  $$ select public.association_id_for_share_link(repeat('a', 64)) $$,
  $$ values ('00000000-0000-4000-8000-0000000000e9'::uuid) $$,
  'the token''s hash names the link''s Association'
);

------------------------------------------------------------------------------
-- As hoa_app, scoped to Beta.
------------------------------------------------------------------------------

select set_config('app.association_id', '00000000-0000-4000-8000-0000000000f9', true);
select results_eq(
  $$ select (select count(*) from public.board_packet_share_link) + (select count(*) from public.board_packet_share_open)
          + (select count(*) from public.board_packet_share_link_off) + (select count(*) from public.board_packet_download) $$,
  $$ values (0::bigint) $$,
  'another Association''s downloads, links and opens are not visible'
);
select throws_ok(
  $$ select pg_temp.share_link(gen_random_uuid(), repeat('b', 64)) $$,
  null, null,
  'a link can''t be written into another Association'
);

select * from finish();
rollback;
