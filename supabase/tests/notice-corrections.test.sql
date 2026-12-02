-- Database boundaries for corrections, withdrawal and related Notices (D-011,
-- D-075, D-081, D-122): a withdrawal is insert-only, once per Notice, with a
-- reason; a related Notice belongs to the same Association and isn't itself.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(10);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000000a3', now(), 'pgtap-corrections-a', false, 'Alpha HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000000b3', now(), 'pgtap-corrections-b', false, 'Beta HOA', 'Lee', 'America/New_York');
insert into public.notice (id, association_id, created_at, meeting_type, meeting_kind, meeting_date, start_time, place)
values
  ('00000000-0000-4000-8000-00000000a3a1', '00000000-0000-4000-8000-0000000000a3', now(), 'board_meeting', 'regular',
   '2026-11-23', '18:30', 'Alpha Clubhouse'),
  ('00000000-0000-4000-8000-00000000a3a2', '00000000-0000-4000-8000-0000000000a3', now(), 'board_meeting', 'regular',
   '2026-11-23', '20:00', 'Alpha Clubhouse'),
  ('00000000-0000-4000-8000-00000000b3b1', '00000000-0000-4000-8000-0000000000b3', now(), 'board_meeting', 'regular',
   '2026-11-23', '18:30', 'Beta Clubhouse');
insert into public.notice_withdrawal (association_id, notice_id, withdrawn_at, withdrawn_by_id, withdrawn_by_name, reason)
values ('00000000-0000-4000-8000-0000000000b3', '00000000-0000-4000-8000-00000000b3b1', now(), gen_random_uuid(),
        'A Manager', 'Postponed.');

grant usage on schema extensions to hoa_app;

------------------------------------------------------------------------------
-- As hoa_app, scoped to Alpha.
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000000a3', true);

select lives_ok(
  $$ update public.notice set related_notice_id = '00000000-0000-4000-8000-00000000a3a2'
     where id = '00000000-0000-4000-8000-00000000a3a1' $$,
  'a Notice links a related Notice of its own Association'
);
select throws_ok(
  $$ update public.notice set related_notice_id = '00000000-0000-4000-8000-00000000b3b1'
     where id = '00000000-0000-4000-8000-00000000a3a2' $$,
  '23503', null,
  'a related Notice cannot belong to another Association'
);
select throws_ok(
  $$ update public.notice set related_notice_id = id where id = '00000000-0000-4000-8000-00000000a3a2' $$,
  '23514', null,
  'a Notice cannot be related to itself'
);
select results_eq(
  $$ select count(*)::int from public.notice_withdrawal $$,
  $$ values (0) $$,
  'another Association''s withdrawals are not visible'
);
select throws_ok(
  $$ insert into public.notice_withdrawal (association_id, notice_id, withdrawn_at, withdrawn_by_id, withdrawn_by_name, reason)
     values ('00000000-0000-4000-8000-0000000000a3', '00000000-0000-4000-8000-00000000a3a1', now(), gen_random_uuid(),
             'A Manager', ' ') $$,
  '23514', null,
  'a withdrawal states its reason'
);
select lives_ok(
  $$ insert into public.notice_withdrawal (association_id, notice_id, withdrawn_at, withdrawn_by_id, withdrawn_by_name, reason)
     values ('00000000-0000-4000-8000-0000000000a3', '00000000-0000-4000-8000-00000000a3a1', now(), gen_random_uuid(),
             'A Manager', 'The Board will meet in December instead.') $$,
  'a Notice is withdrawn with a reason'
);
select throws_ok(
  $$ insert into public.notice_withdrawal (association_id, notice_id, withdrawn_at, withdrawn_by_id, withdrawn_by_name, reason)
     values ('00000000-0000-4000-8000-0000000000a3', '00000000-0000-4000-8000-00000000a3a1', now(), gen_random_uuid(),
             'A Manager', 'Again.') $$,
  '23505', null,
  'a Notice is withdrawn at most once'
);
select throws_ok(
  $$ update public.notice_withdrawal set reason = 'Rewritten' $$,
  '42501', null,
  'a withdrawal cannot be changed'
);
select throws_ok(
  $$ delete from public.notice_withdrawal $$, '42501', null,
  'a withdrawal cannot be deleted, so nothing undoes it'
);
select throws_ok(
  $$ insert into public.notice_withdrawal (association_id, notice_id, withdrawn_at, withdrawn_by_id, withdrawn_by_name, reason)
     values ('00000000-0000-4000-8000-0000000000b3', '00000000-0000-4000-8000-00000000b3b1', now(), gen_random_uuid(),
             'A Manager', 'Smuggled.') $$,
  '42501', null,
  'a withdrawal cannot be written for another Association'
);

reset role;

select * from finish();
rollback;
