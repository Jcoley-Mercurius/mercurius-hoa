-- Database boundaries for actions on Reminders (D-122, D-133, D-135): each stays
-- with its Association, "No action needed" always carries a reason, and nothing
-- recorded is changed or removed.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(7);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000002a1', now(), 'pgtap-reminders-a', false, 'Alpha HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000002b1', now(), 'pgtap-reminders-b', false, 'Beta HOA', 'Lee', 'America/New_York');

grant usage on schema extensions to hoa_app;

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000002a1', true);

select lives_ok(
  $$ insert into public.reminder_action (id, association_id, recorded_at, kind, subject, recorded_by_id, recorded_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000002a1', now(), 'opened', 'bid_request:x', gen_random_uuid(), 'Dana Whitfield') $$,
  'an opening is recorded'
);
select lives_ok(
  $$ insert into public.reminder_action (id, association_id, recorded_at, kind, subject, recorded_by_id, recorded_by_name, reason)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000002a1', now(), 'no_action_needed', 'N5:x', gen_random_uuid(), 'Dana Whitfield', 'The Board has the latest agenda') $$,
  'No action needed is recorded with its reason'
);
select throws_ok(
  $$ insert into public.reminder_action (id, association_id, recorded_at, kind, subject, recorded_by_id, recorded_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000002a1', now(), 'no_action_needed', 'N5:x', gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', null,
  'No action needed needs a reason'
);
select throws_ok(
  $$ insert into public.reminder_action (id, association_id, recorded_at, kind, subject, recorded_by_id, recorded_by_name, reason)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000002a1', now(), 'opened', 'bid_request:x', gen_random_uuid(), 'Dana Whitfield', 'Why') $$,
  '23514', null,
  'an opening has no reason'
);
select throws_ok(
  $$ insert into public.reminder_action (id, association_id, recorded_at, kind, subject, recorded_by_id, recorded_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000002b1', now(), 'opened', 'bid_request:x', gen_random_uuid(), 'Dana Whitfield') $$,
  '42501', null,
  'not for another Association'
);
select throws_ok(
  $$ update public.reminder_action set recorded_by_name = 'Changed' $$,
  '42501', null,
  'an action can''t be changed'
);
select throws_ok(
  $$ delete from public.reminder_action $$,
  '42501', null,
  'an action can''t be removed'
);

select * from finish();
rollback;
