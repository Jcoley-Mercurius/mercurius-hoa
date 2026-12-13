-- Database boundaries for video-conference Notices and their recordings (D-265,
-- D-272): a published version held by video conference carries its meeting
-- link and conference telephone number, a Notice not held that way keeps
-- neither, and only a meeting recording is posted as a link or as a file that
-- isn't a PDF, filed under Meeting recordings or, from its Notice, Other
-- documents. A Notice has one recording.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(13);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone, governing_chapter) values
  ('00000000-0000-4000-8000-0000000009b0', now(), 'pgtap-video-condo', false, 'Gamma Condominium', 'Lee', 'America/New_York', '718');

insert into public.notice (id, association_id, created_at, meeting_type, meeting_kind, meeting_date, start_time, place)
values
  ('00000000-0000-4000-8000-0000000009b1', '00000000-0000-4000-8000-0000000009b0', now(), 'board_meeting', 'regular',
   '2026-12-14', '19:00', 'Gamma Clubhouse, 1 Gamma Way');

insert into public.stored_file (id, association_id, storage_key, content_type, size_bytes, sha256, stored_at) values
  ('00000000-0000-4000-8000-0000000009bf', '00000000-0000-4000-8000-0000000009b0', 'pgtap/9bf', 'application/pdf', 10,
   repeat('0', 64), now()),
  ('00000000-0000-4000-8000-0000000009be', '00000000-0000-4000-8000-0000000009b0', 'pgtap/9be', 'video/mp4', 10,
   repeat('0', 64), now());

grant usage on schema extensions to hoa_app;

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000009b0', true);

------------------------------------------------------------------------------
-- Held by video conference (D-272)
------------------------------------------------------------------------------

select throws_ok(
  $$ update public.notice set meeting_link = 'https://example.com/meet'
     where id = '00000000-0000-4000-8000-0000000009b1' $$,
  '23514', null,
  'a Notice not held by video conference keeps no meeting link'
);
select lives_ok(
  $$ update public.notice set video_conference = true, meeting_link = 'https://example.com/meet'
     where id = '00000000-0000-4000-8000-0000000009b1' $$,
  'a draft held by video conference saves without its telephone number'
);
select throws_ok(
  $$ insert into public.notice_version (id, association_id, notice_id, version, published_at, publisher_id, publisher_name,
                                        authorising_director, meeting_type, meeting_kind, meeting_date, start_time, time_zone,
                                        place, late, video_conference, meeting_link)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000009b0', '00000000-0000-4000-8000-0000000009b1', 1, now(),
             gen_random_uuid(), 'A Manager', 'A Director', 'board_meeting', 'regular', '2026-12-14', '19:00',
             'America/New_York', 'Gamma Clubhouse, 1 Gamma Way', false, true, 'https://example.com/meet') $$,
  '23514', null,
  'a version held by video conference can''t be published without the conference telephone number (B12)'
);
select throws_ok(
  $$ insert into public.notice_version (id, association_id, notice_id, version, published_at, publisher_id, publisher_name,
                                        authorising_director, meeting_type, meeting_kind, meeting_date, start_time, time_zone,
                                        place, late, video_conference, conference_phone)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000009b0', '00000000-0000-4000-8000-0000000009b1', 1, now(),
             gen_random_uuid(), 'A Manager', 'A Director', 'board_meeting', 'regular', '2026-12-14', '19:00',
             'America/New_York', 'Gamma Clubhouse, 1 Gamma Way', false, true, '(239) 555-0142') $$,
  '23514', null,
  'nor without the meeting link'
);
select throws_ok(
  $$ insert into public.notice_version (id, association_id, notice_id, version, published_at, publisher_id, publisher_name,
                                        authorising_director, meeting_type, meeting_kind, meeting_date, start_time, time_zone,
                                        place, late, video_conference, meeting_link, conference_phone)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000009b0', '00000000-0000-4000-8000-0000000009b1', 1, now(),
             gen_random_uuid(), 'A Manager', 'A Director', 'board_meeting', 'regular', '2026-12-14', '19:00',
             'America/New_York', 'Gamma Clubhouse, 1 Gamma Way', false, true, 'javascript:alert(1)', '(239) 555-0142') $$,
  '23514', null,
  'a meeting link is a web address'
);
select lives_ok(
  $$ insert into public.notice_version (id, association_id, notice_id, version, published_at, publisher_id, publisher_name,
                                        authorising_director, meeting_type, meeting_kind, meeting_date, start_time, time_zone,
                                        place, late, video_conference, meeting_link, conference_phone)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000009b0', '00000000-0000-4000-8000-0000000009b1', 1, now(),
             gen_random_uuid(), 'A Manager', 'A Director', 'board_meeting', 'regular', '2026-12-14', '19:00',
             'America/New_York', 'Gamma Clubhouse, 1 Gamma Way', false, true, 'https://example.com/meet', '(239) 555-0142') $$,
  'a version held by video conference publishes with the link, telephone number and physical address'
);

------------------------------------------------------------------------------
-- Recordings (D-265)
------------------------------------------------------------------------------

insert into public.association_document (id, association_id, section, created_at, notice_id) values
  ('00000000-0000-4000-8000-0000000009d1', '00000000-0000-4000-8000-0000000009b0', 'recordings', now(),
   '00000000-0000-4000-8000-0000000009b1');
insert into public.association_document (id, association_id, section, created_at) values
  ('00000000-0000-4000-8000-0000000009d2', '00000000-0000-4000-8000-0000000009b0', 'minutes', now());

select throws_ok(
  $$ insert into public.association_document (id, association_id, section, created_at, notice_id)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000009b0', 'recordings', now(),
             '00000000-0000-4000-8000-0000000009b1') $$,
  '23505', null,
  'a Notice has one recording'
);
select throws_ok(
  $$ insert into public.association_document (id, association_id, section, created_at, notice_id)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000009b0', 'minutes', now(),
             '00000000-0000-4000-8000-0000000009b1') $$,
  '23514', null,
  'a recording is filed under Meeting recordings or Other documents'
);
select lives_ok(
  $$ insert into public.association_document_version (id, association_id, document_id, version, title, document_date,
                                                      posted_link, added_at, added_by_id, added_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000009b0', '00000000-0000-4000-8000-0000000009d1', 1,
             'Recording', '2026-12-14', 'https://example.com/recording', now(), gen_random_uuid(), 'A Manager') $$,
  'a recording is posted as a link'
);
select lives_ok(
  $$ insert into public.association_document_version (id, association_id, document_id, version, title, document_date,
                                                      posted_file_id, added_at, added_by_id, added_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000009b0', '00000000-0000-4000-8000-0000000009d1', 2,
             'Recording', '2026-12-14', '00000000-0000-4000-8000-0000000009be', now(), gen_random_uuid(), 'A Manager') $$,
  'or as its video file, with no accessibility check'
);
select throws_ok(
  $$ insert into public.association_document_version (id, association_id, document_id, version, title, document_date,
                                                      posted_file_id, posted_link, added_at, added_by_id, added_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000009b0', '00000000-0000-4000-8000-0000000009d1', 3,
             'Recording', '2026-12-14', '00000000-0000-4000-8000-0000000009be', 'https://example.com/recording', now(),
             gen_random_uuid(), 'A Manager') $$,
  '23514', null,
  'but not both'
);
select throws_ok(
  $$ insert into public.association_document_version (id, association_id, document_id, version, title, document_date,
                                                      posted_link, added_at, added_by_id, added_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000009b0', '00000000-0000-4000-8000-0000000009d2', 1,
             'Minutes', '2026-12-14', 'https://example.com/minutes', now(), gen_random_uuid(), 'A Manager') $$,
  '23514', 'Only a meeting recording is posted as a link or as a file that isn''t a PDF.',
  'any other document is posted as a file'
);
select throws_ok(
  $$ insert into public.association_document_version (id, association_id, document_id, version, title, document_date,
                                                      posted_file_id, added_at, added_by_id, added_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000009b0', '00000000-0000-4000-8000-0000000009d2', 1,
             'Minutes', '2026-12-14', '00000000-0000-4000-8000-0000000009be', now(), gen_random_uuid(), 'A Manager') $$,
  '23514', 'Only a meeting recording is posted as a link or as a file that isn''t a PDF.',
  'and that file is a PDF'
);

reset role;

select * from finish();
rollback;
