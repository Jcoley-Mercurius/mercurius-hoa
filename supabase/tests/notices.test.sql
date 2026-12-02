-- Database boundaries for Notices (D-010, D-075, D-081, D-122): each Notice stays
-- with its Association, published versions and their agendas are insert-only,
-- and nothing is deleted.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(14);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000000a2', now(), 'pgtap-notices-a', false, 'Alpha HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000000b2', now(), 'pgtap-notices-b', false, 'Beta HOA', 'Lee', 'America/New_York');
insert into public.notice (id, association_id, created_at, meeting_type, meeting_kind, meeting_date, start_time, place)
values
  ('00000000-0000-4000-8000-00000000a0a1', '00000000-0000-4000-8000-0000000000a2', now(), 'board_meeting', 'regular',
   '2026-11-23', '18:30', 'Alpha Clubhouse'),
  ('00000000-0000-4000-8000-00000000b0b1', '00000000-0000-4000-8000-0000000000b2', now(), 'board_meeting', 'regular',
   '2026-11-23', '18:30', 'Beta Clubhouse');
insert into public.agenda_item (id, association_id, notice_id, created_at, position, title) values
  ('00000000-0000-4000-8000-00000000a1a1', '00000000-0000-4000-8000-0000000000a2',
   '00000000-0000-4000-8000-00000000a0a1', now(), 1, 'Call to order'),
  ('00000000-0000-4000-8000-00000000a1a2', '00000000-0000-4000-8000-0000000000a2',
   '00000000-0000-4000-8000-00000000a0a1', now(), 2, 'Adjournment');
insert into public.notice_version (
  id, association_id, notice_id, version, published_at, publisher_id, publisher_name, authorising_director,
  meeting_type, meeting_kind, meeting_date, start_time, time_zone, place, website_deadline, late
) values (
  '00000000-0000-4000-8000-00000000a2a1', '00000000-0000-4000-8000-0000000000a2',
  '00000000-0000-4000-8000-00000000a0a1', 1, now(), gen_random_uuid(), 'A Manager', 'A Director',
  'board_meeting', 'regular', '2026-11-23', '18:30', 'America/New_York', 'Alpha Clubhouse',
  '2026-11-21 23:30+00', false
);
insert into public.notice_version_agenda_item (association_id, notice_version_id, agenda_item_id, position, title)
values ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-00000000a2a1',
        '00000000-0000-4000-8000-00000000a1a1', 1, 'Call to order');

grant usage on schema extensions to hoa_app;

------------------------------------------------------------------------------
-- As hoa_app, scoped to Alpha.
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000000a2', true);

select results_eq(
  $$ select place from public.notice where place like '% Clubhouse' $$,
  $$ values ('Alpha Clubhouse') $$,
  'only the scoped Association''s Notices are visible'
);
select throws_ok(
  $$ insert into public.notice (id, association_id, created_at, meeting_type, meeting_kind, meeting_date, start_time, place)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000b2', now(), 'board_meeting', 'regular',
             '2026-12-01', '18:30', 'Elsewhere') $$,
  '42501', null,
  'a Notice cannot be written for another Association'
);
select throws_ok(
  $$ insert into public.agenda_item (id, association_id, notice_id, created_at, position, title)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-00000000b0b1',
             now(), 1, 'Smuggled') $$,
  '23503', null,
  'an Agenda Item cannot hang off another Association''s Notice'
);
select lives_ok(
  $$ update public.notice set place = 'Alpha Clubhouse, Card Room' where id = '00000000-0000-4000-8000-00000000a0a1' $$,
  'the draft edits freely'
);
select throws_ok(
  $$ update public.notice set created_at = now() - interval '1 day' where id = '00000000-0000-4000-8000-00000000a0a1' $$,
  '42501', null,
  'when a Notice was created cannot be changed'
);
select throws_ok(
  $$ update public.notice set meeting_kind = 'annual' where id = '00000000-0000-4000-8000-00000000a0a1' $$,
  '23514', null,
  'a Board Meeting cannot be an annual meeting'
);
select throws_ok(
  $$ update public.notice_version set place = 'Rewritten' where id = '00000000-0000-4000-8000-00000000a2a1' $$,
  '42501', null,
  'a published version cannot be changed'
);
select throws_ok(
  $$ update public.notice_version_agenda_item set title = 'Rewritten'
     where notice_version_id = '00000000-0000-4000-8000-00000000a2a1' $$,
  '42501', null,
  'a published agenda cannot be changed'
);
select throws_ok(
  $$ insert into public.notice_version (
       id, association_id, notice_id, version, published_at, publisher_id, publisher_name, authorising_director,
       meeting_type, meeting_kind, meeting_date, start_time, time_zone, place, website_deadline, late)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-00000000a0a1', 2,
             now(), gen_random_uuid(), 'A Manager', 'A Director', 'board_meeting', 'regular', '2026-11-23', '18:30',
             'America/New_York', 'Alpha Clubhouse', null, true) $$,
  '23514', null,
  'a late version records the deadline it missed'
);
select throws_ok(
  $$ insert into public.notice_version (
       id, association_id, notice_id, version, published_at, publisher_id, publisher_name, authorising_director,
       meeting_type, meeting_kind, meeting_date, start_time, time_zone, place, website_deadline, late)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-00000000a0a1', 2,
             now(), gen_random_uuid(), 'A Manager', ' ', 'board_meeting', 'regular', '2026-11-23', '18:30',
             'America/New_York', 'Alpha Clubhouse', null, false) $$,
  '23514', null,
  'every publication names its authorising director'
);
select throws_ok(
  $$ delete from public.notice $$, '42501', null,
  'the app role cannot delete a Notice'
);
select throws_ok(
  $$ delete from public.agenda_item $$, '42501', null,
  'the app role cannot delete an Agenda Item; one taken off a draft keeps its row'
);
select throws_ok(
  $$ delete from public.notice_version $$, '42501', null,
  'the app role cannot delete a published version'
);

-- Positions are checked at commit; make it now to see the check.
set constraints agenda_item_position_taken_once immediate;
select throws_ok(
  $$ update public.agenda_item set position = 1 where id = '00000000-0000-4000-8000-00000000a1a2' $$,
  '23505', null,
  'two items cannot share a place on the agenda'
);

reset role;

select * from finish();
rollback;
