-- Database boundaries for Bid Requests (D-021, D-042, D-051, D-110, D-122, D-242):
-- each Bid Request, Scope Line and Candidate stays with its Association, a Bid
-- Request has at most one Incumbent, Not considered carries its reason, a declined
-- reason goes only with declined, and nothing is deleted.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(18);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000000a7', now(), 'pgtap-bids-a', false, 'Alpha HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000000b7', now(), 'pgtap-bids-b', false, 'Beta HOA', 'Lee', 'America/New_York');
insert into public.bid_request (id, association_id, created_at, title, scope, bid_due_on, competitive_bids_required)
values
  ('00000000-0000-4000-8000-00000000a7a1', '00000000-0000-4000-8000-0000000000a7', now(),
   'Alpha landscape', 'Mowing and mulch.', '2026-12-15', 'yes'),
  ('00000000-0000-4000-8000-00000000b7b1', '00000000-0000-4000-8000-0000000000b7', now(),
   'Beta landscape', 'Mowing and mulch.', '2026-12-15', 'unsure');
insert into public.scope_line (id, association_id, bid_request_id, created_at, position, description) values
  ('00000000-0000-4000-8000-00000000a7c1', '00000000-0000-4000-8000-0000000000a7',
   '00000000-0000-4000-8000-00000000a7a1', now(), 1, 'Mowing'),
  ('00000000-0000-4000-8000-00000000a7c2', '00000000-0000-4000-8000-0000000000a7',
   '00000000-0000-4000-8000-00000000a7a1', now(), 2, 'Annual mulch');
insert into public.candidate (id, association_id, bid_request_id, created_at, source, business_name) values
  ('00000000-0000-4000-8000-00000000a7d1', '00000000-0000-4000-8000-0000000000a7',
   '00000000-0000-4000-8000-00000000a7a1', now(), 'incumbent', 'Gulfline Grounds LLC');

grant usage on schema extensions to hoa_app;

------------------------------------------------------------------------------
-- As hoa_app, scoped to Alpha.
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000000a7', true);

select results_eq(
  $$ select title from public.bid_request where title like '% landscape' $$,
  $$ values ('Alpha landscape') $$,
  'only the scoped Association''s Bid Requests are visible'
);
select results_eq(
  $$ select state::text from public.bid_request $$,
  $$ values ('open') $$,
  'a Bid Request is Open from the start'
);
select throws_ok(
  $$ insert into public.bid_request (id, association_id, created_at, title, scope, bid_due_on, competitive_bids_required)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000b7', now(), 'Smuggled', 'Scope', '2026-12-15', 'no') $$,
  '42501', null,
  'a Bid Request cannot be written for another Association'
);
select throws_ok(
  $$ insert into public.scope_line (id, association_id, bid_request_id, created_at, position, description)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a7', '00000000-0000-4000-8000-00000000b7b1',
             now(), 1, 'Smuggled') $$,
  '23503', null,
  'a Scope Line cannot hang off another Association''s Bid Request'
);
select throws_ok(
  $$ insert into public.candidate (id, association_id, bid_request_id, created_at, source, business_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a7', '00000000-0000-4000-8000-00000000b7b1',
             now(), 'manager', 'Smuggled Grounds') $$,
  '23503', null,
  'a Candidate cannot hang off another Association''s Bid Request'
);
select throws_ok(
  $$ insert into public.bid_request (id, association_id, created_at, title, scope, bid_due_on, competitive_bids_required)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a7', now(), 'No date', 'Scope', null, 'no') $$,
  '23502', null,
  'the bid due date is required'
);
select throws_ok(
  $$ insert into public.candidate (id, association_id, bid_request_id, created_at, source, business_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a7', '00000000-0000-4000-8000-00000000a7a1',
             now(), 'incumbent', 'Second Incumbent Inc.') $$,
  '23505', null,
  'a Bid Request has at most one Incumbent'
);
select throws_ok(
  $$ insert into public.candidate (id, association_id, bid_request_id, created_at, source, business_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a7', '00000000-0000-4000-8000-00000000a7a1',
             now(), 'manager', '  gulfline grounds llc ') $$,
  '23505', null,
  'a Vendor is a Candidate once per Bid Request'
);
select throws_ok(
  $$ update public.candidate set not_considered_at = now() where id = '00000000-0000-4000-8000-00000000a7d1' $$,
  '23514', null,
  'Not considered is recorded with its reason'
);
select lives_ok(
  $$ update public.candidate set not_considered_at = now(), not_considered_reason = 'No insurance on file'
     where id = '00000000-0000-4000-8000-00000000a7d1' $$,
  'a Candidate is marked Not considered with its reason'
);
select throws_ok(
  $$ update public.candidate set declined_reason = 'Fully booked' where id = '00000000-0000-4000-8000-00000000a7d1' $$,
  '23514', null,
  'only a declined Candidate carries a declined reason'
);
select throws_ok(
  $$ update public.candidate set outcome = 'declined', declined_reason = '  ' where id = '00000000-0000-4000-8000-00000000a7d1' $$,
  '23514', null,
  'a declined reason cannot be blank'
);
select lives_ok(
  $$ update public.candidate set outcome = 'declined', declined_reason = 'Fully booked for next year'
     where id = '00000000-0000-4000-8000-00000000a7d1' $$,
  'a declined Candidate carries the reason the Vendor gave'
);
select throws_ok(
  $$ update public.candidate set outcome = 'no_response' where id = '00000000-0000-4000-8000-00000000a7d1' $$,
  '23514', null,
  'the declined reason goes when the outcome moves away from declined'
);
select throws_ok(
  $$ update public.candidate set source = 'manager' where id = '00000000-0000-4000-8000-00000000a7d1' $$,
  '42501', null,
  'a Candidate''s source cannot be changed'
);
select throws_ok(
  $$ delete from public.bid_request $$, '42501', null,
  'the app role cannot delete a Bid Request'
);
select throws_ok(
  $$ delete from public.scope_line $$, '42501', null,
  'the app role cannot delete a Scope Line; one taken off keeps its row'
);

-- Positions are checked at commit; make it now to see the check.
set constraints scope_line_position_taken_once immediate;
select throws_ok(
  $$ update public.scope_line set position = 1 where id = '00000000-0000-4000-8000-00000000a7c2' $$,
  '23505', null,
  'two Scope Lines cannot share a place'
);

reset role;

select * from finish();
rollback;
