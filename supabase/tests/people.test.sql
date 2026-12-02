-- Database boundaries for People logins (D-120, D-122, D-126): the Workspace role
-- can't read secrets, Better Auth's role can't read Association data, roles and
-- invitations follow the Association scope, and nothing deletes records.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(20);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000000a1', now(), 'pgtap-people-a', false, 'Alpha HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000000b1', now(), 'pgtap-people-b', false, 'Beta HOA', 'Lee', 'America/New_York');
insert into people."user" (id, name, email) values
  ('00000000-0000-4000-8000-0000000000c1', 'Casey Both', 'casey@pgtap.test');
insert into people.account (account_id, provider_id, user_id, password) values
  ('00000000-0000-4000-8000-0000000000c1', 'credential', '00000000-0000-4000-8000-0000000000c1', 'secret-hash');
insert into public.manager_invitation (id, association_id, email, token_hash, invited_at, expires_at) values
  ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a1', 'casey@pgtap.test', 'hash-a', now(), now() + interval '7 days'),
  ('00000000-0000-4000-8000-0000000000d2', '00000000-0000-4000-8000-0000000000b1', 'casey@pgtap.test', 'hash-b', now(), now() + interval '7 days');
insert into public.manager_role (association_id, person_id, granted_at, invitation_id) values
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000c1', now(), '00000000-0000-4000-8000-0000000000d1'),
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000c1', now(), '00000000-0000-4000-8000-0000000000d2');
insert into public.email_message (association_id, created_at, kind, recipients, subject, body) values
  ('00000000-0000-4000-8000-0000000000a1', now(), 'test', '{casey@pgtap.test}', 'Alpha', 'body'),
  ('00000000-0000-4000-8000-0000000000b1', now(), 'test', '{casey@pgtap.test}', 'Beta', 'body'),
  (null, now(), 'test', '{casey@pgtap.test}', 'No Association', 'body');

grant usage on schema extensions to hoa_app, hoa_people_auth;

------------------------------------------------------------------------------
-- hoa_app: no secrets, only the functions; roles and invitations in scope.
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000000a1', true);

select throws_ok($$ select password from people.account $$, '42501', null,
  'the Workspace role cannot read password hashes');
select throws_ok($$ select secret from people.two_factor $$, '42501', null,
  'the Workspace role cannot read second factors');
select throws_ok($$ select token from people.session $$, '42501', null,
  'the Workspace role cannot read sessions');
select throws_ok($$ select email from people."user" $$, '42501', null,
  'the Workspace role cannot read logins directly');
select results_eq(
  $$ select name from people.login_for_email(' CASEY@pgtap.test ') $$,
  $$ values ('Casey Both') $$,
  'a login is found by its address through the function'
);
select results_eq(
  $$ select count(*)::int from public.managed_associations('00000000-0000-4000-8000-0000000000c1') $$,
  $$ values (2) $$,
  'the picker sees every Association a person manages'
);
select results_eq(
  $$ select association_id from public.manager_role $$,
  $$ values ('00000000-0000-4000-8000-0000000000a1'::uuid) $$,
  'Manager roles follow the Association scope'
);
select results_eq(
  $$ select token_hash from public.manager_invitation $$,
  $$ values ('hash-a') $$,
  'invitations follow the Association scope'
);
select is(
  public.association_id_for_invitation('hash-b'),
  '00000000-0000-4000-8000-0000000000b1'::uuid,
  'a link resolves to its Association id without opening its rows'
);
select results_eq(
  $$ select subject from public.email_message where kind = 'test' $$,
  $$ values ('Alpha') $$,
  'e-mail copies follow the Association scope'
);
select throws_ok(
  $$ insert into public.manager_role (association_id, person_id, granted_at)
     values ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000c1', now()) $$,
  '42501', null,
  'a role on another Association cannot be written'
);

select set_config('app.association_id', '', true);
select results_eq(
  $$ select subject from public.email_message where kind = 'test' $$,
  $$ values ('No Association') $$,
  'with no Association set, only messages of no Association are visible'
);
select throws_ok(
  $$ insert into public.email_message (association_id, created_at, kind, recipients, subject, body)
     values ('00000000-0000-4000-8000-0000000000a1', now(), 'x', '{a@b.test}', 'x', 'x') $$,
  '42501', null,
  'with no Association set, no Association''s message can be written'
);
select throws_ok($$ delete from people.attempt $$, '42501', null,
  'the Workspace role cannot delete attempts');

------------------------------------------------------------------------------
-- hoa_people_auth: its own tables only.
------------------------------------------------------------------------------

reset role;
set local role hoa_people_auth;

select results_eq(
  $$ select name from people."user" where id = '00000000-0000-4000-8000-0000000000c1' $$,
  $$ values ('Casey Both') $$,
  'Better Auth''s role reads logins'
);
select throws_ok($$ select 1 from public.association $$, '42501', null,
  'Better Auth''s role cannot read Associations');
select throws_ok($$ select 1 from public.manager_role $$, '42501', null,
  'Better Auth''s role cannot read Manager roles');
select throws_ok($$ select 1 from public.audit_log $$, '42501', null,
  'Better Auth''s role cannot read the audit log');
select throws_ok($$ delete from people."user" $$, '42501', null,
  'Better Auth''s role cannot delete a login');

reset role;

select is(
  (select array_agg(c.relname::text order by c.relname::text)
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname in ('public', 'people') and c.relkind in ('r', 'p')
       and (has_table_privilege('hoa_people_auth', c.oid, 'DELETE')
         or has_table_privilege('hoa_app', c.oid, 'DELETE')
         or has_table_privilege('hoa_people_auth', c.oid, 'TRUNCATE')
         or has_table_privilege('hoa_app', c.oid, 'TRUNCATE'))),
  array['session', 'verification'],
  'the only deletes any app role holds are spent sessions and verification values'
);

select * from finish();
rollback;
