-- Database boundaries for the launch checklist's contracts line (D-099, D-122,
-- D-139): a tick stays with its Association, is made once and is never undone.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(5);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000001a1', now(), 'pgtap-launch-a', false, 'Alpha HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000001b1', now(), 'pgtap-launch-b', false, 'Beta HOA', 'Lee', 'America/New_York');

grant usage on schema extensions to hoa_app;

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000001a1', true);

select lives_ok(
  $$ insert into public.launch_contracts_ticked (association_id, recorded_at, recorded_by_id, recorded_by_name)
     values ('00000000-0000-4000-8000-0000000001a1', now(), gen_random_uuid(), 'Dana Whitfield') $$,
  'the contracts line is ticked'
);
select throws_ok(
  $$ insert into public.launch_contracts_ticked (association_id, recorded_at, recorded_by_id, recorded_by_name)
     values ('00000000-0000-4000-8000-0000000001a1', now(), gen_random_uuid(), 'Dana Whitfield') $$,
  '23505', null,
  'once'
);
select throws_ok(
  $$ insert into public.launch_contracts_ticked (association_id, recorded_at, recorded_by_id, recorded_by_name)
     values ('00000000-0000-4000-8000-0000000001b1', now(), gen_random_uuid(), 'Dana Whitfield') $$,
  '42501', null,
  'not for another Association'
);
select throws_ok(
  $$ update public.launch_contracts_ticked set recorded_by_name = 'Changed' $$,
  '42501', null,
  'a tick can''t be changed'
);
select throws_ok(
  $$ delete from public.launch_contracts_ticked $$,
  '42501', null,
  'a tick can''t be undone'
);

select * from finish();
rollback;
