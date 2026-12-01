-- Database boundaries for the foundation (D-120, D-122): Association isolation
-- under the per-transaction setting, no deletes by any app role, and an audit
-- log nobody can change.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(16);

-- Two Associations with a row in every table, written as the owner.
insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone) values
  ('00000000-0000-4000-8000-00000000000a', now(), 'pgtap-alpha', false, 'Alpha HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-00000000000b', now(), 'pgtap-beta', false, 'Beta HOA', 'Lee', 'America/New_York');
insert into public.association_budget (association_id, fiscal_year, amount_cents, recorded_at) values
  ('00000000-0000-4000-8000-00000000000a', 2026, 100, now()),
  ('00000000-0000-4000-8000-00000000000b', 2026, 200, now());
insert into public.site_status_event (association_id, change, occurred_at, authorising_director) values
  ('00000000-0000-4000-8000-00000000000a', 'launched', now(), 'A Director'),
  ('00000000-0000-4000-8000-00000000000b', 'launched', now(), 'B Director');
insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command) values
  ('00000000-0000-4000-8000-00000000000a', now(), 'staff', gen_random_uuid(), 'Tester', 'test.a'),
  ('00000000-0000-4000-8000-00000000000b', now(), 'staff', gen_random_uuid(), 'Tester', 'test.b');

grant usage on schema extensions to hoa_app;

------------------------------------------------------------------------------
-- Isolation: as hoa_app, scoped to Alpha, Beta's rows don't exist.
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-00000000000a', true);

select results_eq(
  $$ select legal_name from public.association where subdomain like 'pgtap-%' $$,
  $$ values ('Alpha HOA') $$,
  'only the scoped Association is visible'
);
select results_eq(
  $$ select amount_cents from public.association_budget
     where association_id in ('00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000b') $$,
  $$ values (100::bigint) $$,
  'only the scoped Association''s budgets are visible'
);
select is_empty(
  $$ select 1 from public.site_status_event where association_id = '00000000-0000-4000-8000-00000000000b' $$,
  'another Association''s site events are invisible'
);
select is_empty(
  $$ select 1 from public.audit_log where association_id = '00000000-0000-4000-8000-00000000000b' $$,
  'another Association''s audit entries are invisible'
);
select throws_ok(
  $$ insert into public.association_budget (association_id, fiscal_year, amount_cents, recorded_at)
     values ('00000000-0000-4000-8000-00000000000b', 2027, 1, now()) $$,
  '42501', null,
  'a row for another Association cannot be written'
);
select results_eq(
  $$ with changed as (update public.association set display_name = 'Hijacked'
       where id = '00000000-0000-4000-8000-00000000000b' returning 1)
     select count(*)::int from changed $$,
  $$ values (0) $$,
  'another Association cannot be updated'
);
select throws_ok(
  $$ update public.association set subdomain = 'renamed' where id = '00000000-0000-4000-8000-00000000000a' $$,
  '42501', null,
  'the app role cannot change a subdomain'
);

select set_config('app.association_id', '', true);
select is_empty(
  $$ select 1 from public.association where subdomain like 'pgtap-%' $$,
  'without the setting, no Association is visible'
);
select is(
  public.association_id_for_subdomain('PGTAP-BETA'),
  '00000000-0000-4000-8000-00000000000b'::uuid,
  'an address resolves to its Association id without opening its rows'
);

------------------------------------------------------------------------------
-- No app role can delete anything; the audit log can't be changed.
------------------------------------------------------------------------------

select set_config('app.association_id', '00000000-0000-4000-8000-00000000000a', true);
select throws_ok(
  $$ delete from public.association_budget $$, '42501', null,
  'the app role cannot delete'
);
select throws_ok(
  $$ update public.audit_log set command = 'rewritten' $$, '42501', null,
  'the app role cannot update the audit log'
);
select throws_ok(
  $$ delete from public.audit_log $$, '42501', null,
  'the app role cannot delete from the audit log'
);

reset role;

select is_empty(
  $$ select r.rolname || ' on ' || c.relname
     from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
     cross join pg_roles r
     where n.nspname = 'public'
       and c.relkind in ('r', 'p')
       and (r.rolname like 'hoa\_%' or r.rolname in ('anon', 'authenticated', 'service_role'))
       and (has_table_privilege(r.oid, c.oid, 'DELETE') or has_table_privilege(r.oid, c.oid, 'TRUNCATE')) $$,
  'no app or API role holds DELETE or TRUNCATE on any table'
);
select throws_ok(
  $$ update public.audit_log set command = 'rewritten' $$, '42501',
  'The audit log cannot be changed or deleted',
  'not even the owner can update the audit log'
);
select throws_ok(
  $$ delete from public.audit_log $$, '42501',
  'The audit log cannot be changed or deleted',
  'not even the owner can delete from the audit log'
);
select throws_ok(
  $$ truncate public.audit_log cascade $$, '42501',
  'The audit log cannot be changed or deleted',
  'not even the owner can truncate the audit log'
);

select * from finish();
rollback;
