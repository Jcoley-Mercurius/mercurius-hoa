-- Database boundaries for a condominium's launch checklist lines (D-122,
-- D-182, D-269): each is ticked once, stays with its Association, is never
-- undone, and a Chapter 720 Association has neither.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(7);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone, governing_chapter) values
  ('00000000-0000-4000-8000-0000000009a0', now(), 'pgtap-launch-hoa', false, 'Alpha HOA', 'Lee', 'America/New_York', '720'),
  ('00000000-0000-4000-8000-0000000009b0', now(), 'pgtap-launch-condo', false, 'Beta Condominium', 'Lee', 'America/New_York', '718'),
  ('00000000-0000-4000-8000-0000000009c0', now(), 'pgtap-launch-condo-2', false, 'Gamma Condominium', 'Lee', 'America/New_York', '718');

grant usage on schema extensions to hoa_app;

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000009b0', true);

select lives_ok(
  $$ insert into public.launch_condominium_line_ticked (association_id, line, recorded_at, recorded_by_id, recorded_by_name)
     values ('00000000-0000-4000-8000-0000000009b0', 'division_account', now(), gen_random_uuid(), 'Dana Whitfield'),
            ('00000000-0000-4000-8000-0000000009b0', 'notice_location_rule', now(), gen_random_uuid(), 'Dana Whitfield') $$,
  'a condominium ticks both lines'
);
select throws_ok(
  $$ insert into public.launch_condominium_line_ticked (association_id, line, recorded_at, recorded_by_id, recorded_by_name)
     values ('00000000-0000-4000-8000-0000000009b0', 'division_account', now(), gen_random_uuid(), 'Dana Whitfield') $$,
  '23505', null,
  'once each'
);
select throws_ok(
  $$ insert into public.launch_condominium_line_ticked (association_id, line, recorded_at, recorded_by_id, recorded_by_name)
     values ('00000000-0000-4000-8000-0000000009b0', 'contracts', now(), gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', null,
  'only the two lines'
);
select throws_ok(
  $$ insert into public.launch_condominium_line_ticked (association_id, line, recorded_at, recorded_by_id, recorded_by_name)
     values ('00000000-0000-4000-8000-0000000009c0', 'division_account', now(), gen_random_uuid(), 'Dana Whitfield') $$,
  '42501', null,
  'not for another Association'
);
select throws_ok(
  $$ update public.launch_condominium_line_ticked set recorded_by_name = 'Changed' $$,
  '42501', null,
  'a tick can''t be changed'
);
select throws_ok(
  $$ delete from public.launch_condominium_line_ticked $$,
  '42501', null,
  'a tick can''t be undone'
);

select set_config('app.association_id', '00000000-0000-4000-8000-0000000009a0', true);
select throws_ok(
  $$ insert into public.launch_condominium_line_ticked (association_id, line, recorded_at, recorded_by_id, recorded_by_name)
     values ('00000000-0000-4000-8000-0000000009a0', 'division_account', now(), gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', 'The Division online account and notice-location lines are a condominium''s.',
  'a Chapter 720 Association has neither line'
);

select * from finish();
rollback;
