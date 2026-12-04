-- Database boundaries for Access Requests (D-057, D-058, D-060, D-092): requests
-- and decisions stay with their Association; a form request keeps its statement
-- and a paper one its original; a request is granted or refused at most once;
-- nothing can be changed or deleted.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(12);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000002a0', now(), 'pgtap-request-a', false, 'Alpha HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000002b0', now(), 'pgtap-request-b', false, 'Beta HOA', 'Lee', 'America/New_York');
insert into public.roster_owner (id, association_id, created_at, name, mailing_address) values
  ('00000000-0000-4000-8000-0000000002a1', '00000000-0000-4000-8000-0000000002a0', now(), 'Ada Owner', '1 Alpha Way');
insert into public.stored_file (id, association_id, storage_key, content_type, size_bytes, sha256, stored_at) values
  ('00000000-0000-4000-8000-0000000002a2', '00000000-0000-4000-8000-0000000002a0', 'pgtap/request-original',
   'application/pdf', 10, repeat('a', 64), now());
insert into public.access_request (id, association_id, channel, recorded_at, received_on, name, property_address, email, statement)
  values ('00000000-0000-4000-8000-0000000002b1', '00000000-0000-4000-8000-0000000002b0', 'online', now(), current_date,
          'Beta Person', '1 Beta Way', 'beta@pgtap.test', 'I own it.');

grant usage on schema extensions to hoa_app;

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000002a0', true);

-- ---- Requests ----

select lives_ok(
  $$ insert into public.access_request (id, association_id, channel, recorded_at, received_on, name, property_address, email, statement)
     values ('00000000-0000-4000-8000-0000000002a3', '00000000-0000-4000-8000-0000000002a0', 'online', now(), current_date,
             'Ada Owner', '1 Alpha Way', 'ada@pgtap.test', 'I own the Parcel at this property address.');
     insert into public.access_request (id, association_id, channel, recorded_at, received_on, name, property_address, email,
                                        file_id, recorded_by_id, recorded_by_name)
     values ('00000000-0000-4000-8000-0000000002a4', '00000000-0000-4000-8000-0000000002a0', 'paper', now(), current_date,
             'Ada Owner', '1 Alpha Way', 'ada@pgtap.test', '00000000-0000-4000-8000-0000000002a2',
             '00000000-0000-4000-8000-0000000002af', 'A Manager') $$,
  'a form request with its statement, and a paper one with its original, are recorded'
);
select is_empty(
  $$ select 1 from public.access_request where email = 'beta@pgtap.test' $$,
  'another Association''s requests are not visible'
);
select throws_ok(
  $$ insert into public.access_request (association_id, channel, recorded_at, received_on, name, property_address, email, statement)
     values ('00000000-0000-4000-8000-0000000002b0', 'online', now(), current_date, 'X', '1 Beta Way', 'x@pgtap.test', 'I own it.') $$,
  '42501', null,
  'a request cannot be recorded in another Association'
);
select throws_ok(
  $$ insert into public.access_request (association_id, channel, recorded_at, received_on, name, property_address, email)
     values ('00000000-0000-4000-8000-0000000002a0', 'online', now(), current_date, 'X', '1 Alpha Way', 'x@pgtap.test') $$,
  '23514', null,
  'a form request needs its ticked statement'
);
select throws_ok(
  $$ insert into public.access_request (association_id, channel, recorded_at, received_on, name, property_address, email,
                                        recorded_by_id, recorded_by_name)
     values ('00000000-0000-4000-8000-0000000002a0', 'paper', now(), current_date, 'X', '1 Alpha Way', 'x@pgtap.test',
             '00000000-0000-4000-8000-0000000002af', 'A Manager') $$,
  '23514', null,
  'a paper request needs its original'
);

-- ---- Decisions ----

select lives_ok(
  $$ insert into public.access_request_decision (association_id, access_request_id, decided_at, decided_by_id, decided_by_name,
                                                 outcome, hold_note, held_suggestions)
     values ('00000000-0000-4000-8000-0000000002a0', '00000000-0000-4000-8000-0000000002a3', now(),
             '00000000-0000-4000-8000-0000000002af', 'A Manager', 'held', 'Waiting for the sale', '{}');
     insert into public.access_request_decision (association_id, access_request_id, decided_at, decided_by_id, decided_by_name,
                                                 outcome, roster_owner_id)
     values ('00000000-0000-4000-8000-0000000002a0', '00000000-0000-4000-8000-0000000002a3', now(),
             '00000000-0000-4000-8000-0000000002af', 'A Manager', 'granted', '00000000-0000-4000-8000-0000000002a1') $$,
  'a request is held, then granted to a person on the Roster'
);
select throws_ok(
  $$ insert into public.access_request_decision (association_id, access_request_id, decided_at, decided_by_id, decided_by_name,
                                                 outcome, refusal_reason)
     values ('00000000-0000-4000-8000-0000000002a0', '00000000-0000-4000-8000-0000000002a3', now(),
             '00000000-0000-4000-8000-0000000002af', 'A Manager', 'refused', 'duplicate') $$,
  '23505', null,
  'a request granted is never refused as well'
);
select throws_ok(
  $$ insert into public.access_request_decision (association_id, access_request_id, decided_at, decided_by_id, decided_by_name,
                                                 outcome, refusal_reason)
     values ('00000000-0000-4000-8000-0000000002a0', '00000000-0000-4000-8000-0000000002a4', now(),
             '00000000-0000-4000-8000-0000000002af', 'A Manager', 'refused', 'other') $$,
  '23514', null,
  'a refusal for another reason needs the Manager''s words'
);
select throws_ok(
  $$ insert into public.access_request_decision (association_id, access_request_id, decided_at, decided_by_id, decided_by_name, outcome)
     values ('00000000-0000-4000-8000-0000000002a0', '00000000-0000-4000-8000-0000000002a4', now(),
             '00000000-0000-4000-8000-0000000002af', 'A Manager', 'granted') $$,
  '23514', null,
  'a grant names the person on the Roster'
);

-- ---- Nothing is changed or deleted (D-060) ----

select throws_ok(
  $$ update public.access_request set name = 'Someone else' $$,
  '42501', null,
  'a request cannot be changed'
);
select throws_ok(
  $$ delete from public.access_request_decision $$,
  '42501', null,
  'a decision cannot be deleted'
);
select throws_ok(
  $$ delete from public.access_request $$,
  '42501', null,
  'a request cannot be deleted'
);

select * from finish();
rollback;
