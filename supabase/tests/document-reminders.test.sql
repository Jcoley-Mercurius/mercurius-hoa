-- Database boundaries for the documents and launch Reminders' checklist lines
-- (D-122, D-135, D-139, D-147): a copy-or-notice duty is closed once, either
-- ticked done or Not done with a reason; L2 is recorded only against a launch of
-- its Association that recorded a previous website's address, once, done or Not
-- done; both stay insert-only and scoped to their Association.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(12);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000003a1', now(), 'pgtap-reminders-a', false, 'Alpha HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000003b1', now(), 'pgtap-reminders-b', false, 'Beta HOA', 'Lee', 'America/New_York');
insert into public.association_document (id, association_id, section, fiscal_year, proposed, created_at) values
  ('00000000-0000-4000-8000-00000003a0d1', '00000000-0000-4000-8000-0000000003a1', 'budgets', 2026, false, now()),
  ('00000000-0000-4000-8000-00000003a0d2', '00000000-0000-4000-8000-0000000003a1', 'financial_reports', 2025, false, now());
insert into public.site_status_event (id, association_id, change, occurred_at, authorising_director, previous_website) values
  ('00000000-0000-4000-8000-00000003a0e1', '00000000-0000-4000-8000-0000000003a1', 'launched', now(), 'Marjorie Keane',
   'www.alpha-hoa.example.com'),
  ('00000000-0000-4000-8000-00000003a0e2', '00000000-0000-4000-8000-0000000003a1', 'launched', now(), 'Marjorie Keane', 'none'),
  ('00000000-0000-4000-8000-00000003b0e1', '00000000-0000-4000-8000-0000000003b1', 'launched', now(), 'Someone Else',
   'www.beta-hoa.example.com');

grant usage on schema extensions to hoa_app;

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000003a1', true);

-- ---- Copy-or-notice duties: done or Not done (D-135) ----

select lives_ok(
  $$ insert into public.copy_or_notice_done (document_id, association_id, not_done_reason, recorded_at, recorded_by_id, recorded_by_name)
     values ('00000000-0000-4000-8000-00000003a0d1', '00000000-0000-4000-8000-0000000003a1',
             'The Board mailed the budget with the assessment notice instead.', now(), gen_random_uuid(), 'Dana Whitfield') $$,
  'an overdue duty is closed as Not done with a reason'
);
select throws_ok(
  $$ insert into public.copy_or_notice_done (document_id, association_id, done_on, recorded_at, recorded_by_id, recorded_by_name)
     values ('00000000-0000-4000-8000-00000003a0d1', '00000000-0000-4000-8000-0000000003a1', '2026-11-16', now(),
             gen_random_uuid(), 'Dana Whitfield') $$,
  '23505', null,
  'and then can''t be ticked as well'
);
select throws_ok(
  $$ insert into public.copy_or_notice_done (document_id, association_id, done_on, not_done_reason, recorded_at, recorded_by_id, recorded_by_name)
     values ('00000000-0000-4000-8000-00000003a0d2', '00000000-0000-4000-8000-0000000003a1', '2026-11-16', 'Both',
             now(), gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', null,
  'a duty is done or Not done, not both'
);
select throws_ok(
  $$ insert into public.copy_or_notice_done (document_id, association_id, recorded_at, recorded_by_id, recorded_by_name)
     values ('00000000-0000-4000-8000-00000003a0d2', '00000000-0000-4000-8000-0000000003a1', now(),
             gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', null,
  'nor neither'
);

-- ---- L2: the previous website retired or redirected (D-147) ----

select lives_ok(
  $$ insert into public.previous_website_retired (site_status_event_id, association_id, done_on, recorded_at, recorded_by_id, recorded_by_name)
     values ('00000000-0000-4000-8000-00000003a0e1', '00000000-0000-4000-8000-0000000003a1', '2026-11-18', now(),
             gen_random_uuid(), 'Dana Whitfield') $$,
  'a launch''s previous website is ticked retired'
);
select throws_ok(
  $$ insert into public.previous_website_retired (site_status_event_id, association_id, not_done_reason, recorded_at, recorded_by_id, recorded_by_name)
     values ('00000000-0000-4000-8000-00000003a0e1', '00000000-0000-4000-8000-0000000003a1', 'Changed my mind', now(),
             gen_random_uuid(), 'Dana Whitfield') $$,
  '23505', null,
  'once'
);
select throws_ok(
  $$ insert into public.previous_website_retired (site_status_event_id, association_id, done_on, recorded_at, recorded_by_id, recorded_by_name)
     values ('00000000-0000-4000-8000-00000003a0e2', '00000000-0000-4000-8000-0000000003a1', '2026-11-18', now(),
             gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', 'Only a launch that recorded a previous website''s address has it to retire.',
  'not for a launch with no previous website'
);
select throws_ok(
  $$ insert into public.previous_website_retired (site_status_event_id, association_id, done_on, recorded_at, recorded_by_id, recorded_by_name)
     values ('00000000-0000-4000-8000-00000003b0e1', '00000000-0000-4000-8000-0000000003a1', '2026-11-18', now(),
             gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', 'Only a launch that recorded a previous website''s address has it to retire.',
  'not against another Association''s launch'
);
select throws_ok(
  $$ insert into public.previous_website_retired (site_status_event_id, association_id, done_on, recorded_at, recorded_by_id, recorded_by_name)
     values ('00000000-0000-4000-8000-00000003b0e1', '00000000-0000-4000-8000-0000000003b1', '2026-11-18', now(),
             gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', null,
  'nor for another Association, whose launches the row can''t see'
);

-- ---- Insert-only (D-122) ----

select throws_ok(
  $$ update public.copy_or_notice_done set not_done_reason = 'Changed' $$,
  '42501', null,
  'a Not done can''t be changed'
);
select throws_ok(
  $$ update public.previous_website_retired set done_on = '2026-11-19' $$,
  '42501', null,
  'an L2 record can''t be changed'
);
select throws_ok(
  $$ delete from public.previous_website_retired $$,
  '42501', null,
  'an L2 record can''t be deleted'
);

select * from finish();
rollback;
