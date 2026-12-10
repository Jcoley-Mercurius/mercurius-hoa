-- Database boundaries for the weekday digest (D-073, D-122, D-137, D-138): the
-- job lists only launched, non-demo Associations with the digest on that haven't
-- left; each day's run stays with its Association, is kept once, and is never
-- changed or removed.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(12);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000009a1', now(), 'pgtap-digest-live', false, 'Live HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000009a2', now(), 'pgtap-digest-unlaunched', false, 'Unlaunched HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000009a3', now(), 'pgtap-digest-demo', true, 'Demo HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000009a4', now(), 'pgtap-digest-off', false, 'Off HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000009a5', now(), 'pgtap-digest-left', false, 'Left HOA', 'Escambia', 'America/Chicago');

update public.association set digest_email = false where id = '00000000-0000-4000-8000-0000000009a4';

insert into public.site_status_event (association_id, change, occurred_at, authorising_director, previous_website, reason) values
  ('00000000-0000-4000-8000-0000000009a1', 'launched', '2027-01-04 15:00+00', 'A Director', 'none', null),
  ('00000000-0000-4000-8000-0000000009a1', 'taken_offline', '2027-02-01 15:00+00', 'A Director', null, 'Maintenance'),
  ('00000000-0000-4000-8000-0000000009a1', 'launched', '2027-02-02 15:00+00', 'A Director', 'none', null),
  ('00000000-0000-4000-8000-0000000009a3', 'launched', '2027-01-04 15:00+00', 'A Director', 'none', null),
  ('00000000-0000-4000-8000-0000000009a4', 'launched', '2027-01-04 15:00+00', 'A Director', 'none', null),
  ('00000000-0000-4000-8000-0000000009a5', 'launched', '2027-01-04 15:00+00', 'A Director', 'none', null);

insert into public.association_departure (association_id, left_at, authorising_director, written_instruction, recorded_by_staff_id) values
  ('00000000-0000-4000-8000-0000000009a5', now(), 'A Director', 'Letter', gen_random_uuid());

grant usage on schema extensions to hoa_app;

set local role hoa_app;
select set_config('app.association_id', '', true);

select is(
  (select count(*)::int from public.reminder_digest_associations()
   where association_id::text like '00000000-0000-4000-8000-0000000009a%'),
  1,
  'only the launched, non-demo Association with the digest on that hasn''t left is listed'
);
select is(
  (select first_launched_at from public.reminder_digest_associations('00000000-0000-4000-8000-0000000009a1')),
  '2027-01-04 15:00+00'::timestamptz,
  'with its first launch, even after being offline and launched again'
);
select is(
  (select count(*)::int from public.reminder_digest_associations('00000000-0000-4000-8000-0000000009a3')),
  0,
  'a demo is never listed'
);
select is(
  (select count(*)::int from public.reminder_digest_associations('00000000-0000-4000-8000-0000000009a2')),
  0,
  'nor one never launched'
);
select is(
  (select count(*)::int from public.reminder_digest_associations('00000000-0000-4000-8000-0000000009a4')),
  0,
  'nor one with the digest switched off'
);
select is(
  (select count(*)::int from public.reminder_digest_associations('00000000-0000-4000-8000-0000000009a5')),
  0,
  'nor one that has left'
);

select set_config('app.association_id', '00000000-0000-4000-8000-0000000009a1', true);

select lives_ok(
  $$ update public.association set digest_email = false where id = '00000000-0000-4000-8000-0000000009a1' $$,
  'a Manager can switch the digest'
);
select lives_ok(
  $$ insert into public.reminder_digest_run (association_id, local_date, ran_at, reminders, emailed)
     values ('00000000-0000-4000-8000-0000000009a1', '2027-03-04', now(), '{"S2:retention_rules": "later"}', 2) $$,
  'a day''s run is kept'
);
select throws_ok(
  $$ insert into public.reminder_digest_run (association_id, local_date, ran_at, reminders, emailed)
     values ('00000000-0000-4000-8000-0000000009a1', '2027-03-04', now(), '{}', 0) $$,
  '23505', null,
  'once a day'
);
select throws_ok(
  $$ insert into public.reminder_digest_run (association_id, local_date, ran_at, reminders, emailed)
     values ('00000000-0000-4000-8000-0000000009a4', '2027-03-04', now(), '{}', 0) $$,
  '42501', null,
  'not for another Association'
);
select throws_ok(
  $$ update public.reminder_digest_run set emailed = 0 $$,
  '42501', null,
  'a run can''t be changed'
);
select throws_ok(
  $$ delete from public.reminder_digest_run $$,
  '42501', null,
  'a run can''t be removed'
);

select * from finish();
rollback;
