-- Database boundaries for closing bidding and the Bid List (D-044, D-046,
-- D-122): close, reopen and cancel events and Bid List versions stay with their
-- Association and Bid Request, each event carries what its kind needs, a Bid List
-- entry's Bid is on the same Bid Request, and all of it is insert-only. Only the
-- state column of a Bid Request is newly writable.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(16);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000000ac', now(), 'pgtap-close-a', false, 'Alpha HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000000bc', now(), 'pgtap-close-b', false, 'Beta HOA', 'Lee', 'America/New_York');
insert into public.bid_request (id, association_id, created_at, title, scope, bid_due_on, competitive_bids_required)
values
  ('00000000-0000-4000-8000-00000000aca1', '00000000-0000-4000-8000-0000000000ac', now(),
   'Alpha landscape', 'Mowing and mulch.', '2026-11-15', 'yes'),
  ('00000000-0000-4000-8000-00000000aca2', '00000000-0000-4000-8000-0000000000ac', now(),
   'Alpha pool', 'Resurfacing.', '2026-11-15', 'no'),
  ('00000000-0000-4000-8000-00000000bca1', '00000000-0000-4000-8000-0000000000bc', now(),
   'Beta landscape', 'Mowing and mulch.', '2026-11-15', 'unsure');
insert into public.candidate (id, association_id, bid_request_id, created_at, source, business_name, outcome) values
  ('00000000-0000-4000-8000-00000000acd1', '00000000-0000-4000-8000-0000000000ac',
   '00000000-0000-4000-8000-00000000aca1', now(), 'incumbent', 'Gulfline Grounds LLC', 'bid_received'),
  ('00000000-0000-4000-8000-00000000acd2', '00000000-0000-4000-8000-0000000000ac',
   '00000000-0000-4000-8000-00000000aca2', now(), 'manager', 'Aqua Pools', 'bid_received');
insert into public.stored_file (id, association_id, stored_at, content_type, size_bytes, sha256, storage_key)
values
  ('00000000-0000-4000-8000-00000000acf1', '00000000-0000-4000-8000-0000000000ac', now(), 'application/pdf', 10,
   repeat('a', 64), 'pgtap/close-a1'),
  ('00000000-0000-4000-8000-00000000acf2', '00000000-0000-4000-8000-0000000000ac', now(), 'application/pdf', 10,
   repeat('b', 64), 'pgtap/close-a2');
insert into public.bid_version (
  id, association_id, bid_request_id, candidate_id, version, recorded_at, entered_by_kind, entered_by_id,
  entered_by_name, file_id, received_on, channel, amount_cents, price_basis, thirty_day_cancellation,
  general_liability, workers_comp
) values
  ('00000000-0000-4000-8000-00000000acb1', '00000000-0000-4000-8000-0000000000ac',
   '00000000-0000-4000-8000-00000000aca1', '00000000-0000-4000-8000-00000000acd1', 1, now(), 'manager',
   gen_random_uuid(), 'Dana Whitfield', '00000000-0000-4000-8000-00000000acf1', '2026-11-12', 'email', 5880000,
   'per_year', 'yes', 'on_file', 'on_file'),
  ('00000000-0000-4000-8000-00000000acb2', '00000000-0000-4000-8000-0000000000ac',
   '00000000-0000-4000-8000-00000000aca2', '00000000-0000-4000-8000-00000000acd2', 1, now(), 'manager',
   gen_random_uuid(), 'Dana Whitfield', '00000000-0000-4000-8000-00000000acf2', '2026-11-12', 'email', 2500000,
   'one_time', 'not_stated', 'on_file', 'on_file');
insert into public.bidding_event (id, association_id, bid_request_id, occurred_at, kind, actor_id, actor_name, reason)
values
  ('00000000-0000-4000-8000-00000000bce1', '00000000-0000-4000-8000-0000000000bc',
   '00000000-0000-4000-8000-00000000bca1', now(), 'cancelled', gen_random_uuid(), 'Beta Manager', 'Beta cancel.');

grant usage on schema extensions to hoa_app;

------------------------------------------------------------------------------
-- As hoa_app, scoped to Alpha.
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000000ac', true);

-- ---- The state moves; nothing else about the Bid Request is newly writable ----

select lives_ok(
  $$ update public.bid_request set state = 'bidding_closed' where id = '00000000-0000-4000-8000-00000000aca1' $$,
  'closing moves the Bid Request''s state'
);

-- ---- Events carry what their kind needs ----

select lives_ok(
  $$ insert into public.bidding_event (
       id, association_id, bid_request_id, occurred_at, kind, actor_id, actor_name, closed_on, authorising_director)
     values ('00000000-0000-4000-8000-00000000ace1', '00000000-0000-4000-8000-0000000000ac',
             '00000000-0000-4000-8000-00000000aca1', now(), 'closed', gen_random_uuid(), 'Dana Whitfield',
             '2026-11-17', 'Ruth Alvarez') $$,
  'a close is recorded with its date and authorising director'
);
select throws_ok(
  $$ insert into public.bidding_event (id, association_id, bid_request_id, occurred_at, kind, actor_id, actor_name, closed_on)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000ac', '00000000-0000-4000-8000-00000000aca1', now(),
             'closed', gen_random_uuid(), 'Dana Whitfield', '2026-11-17') $$,
  '23514', null,
  'a close without an authorising director is refused'
);
select throws_ok(
  $$ insert into public.bidding_event (id, association_id, bid_request_id, occurred_at, kind, actor_id, actor_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000ac', '00000000-0000-4000-8000-00000000aca1', now(),
             'reopened', gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', null,
  'a reopening without a reason is refused'
);
select throws_ok(
  $$ insert into public.bidding_event (id, association_id, bid_request_id, occurred_at, kind, actor_id, actor_name, closed_on)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000ac', '00000000-0000-4000-8000-00000000aca1', now(),
             'cancelled', gen_random_uuid(), 'Dana Whitfield', '2026-11-17') $$,
  '23514', null,
  'a cancel without a reason is refused'
);
select results_eq(
  $$ select actor_name from public.bidding_event $$,
  $$ values ('Dana Whitfield') $$,
  'only the scoped Association''s events are visible'
);
select throws_ok(
  $$ insert into public.bidding_event (id, association_id, bid_request_id, occurred_at, kind, actor_id, actor_name, reason)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000bc', '00000000-0000-4000-8000-00000000bca1', now(),
             'reopened', gen_random_uuid(), 'Dana Whitfield', 'Into Beta.') $$,
  '42501', null,
  'an event cannot be recorded in another Association'
);

-- ---- Bid List versions ----

select lives_ok(
  $$ insert into public.bid_list_version (id, association_id, bid_request_id, version, prepared_at, closed_on, cause)
     values ('00000000-0000-4000-8000-00000000acc1', '00000000-0000-4000-8000-0000000000ac',
             '00000000-0000-4000-8000-00000000aca1', 1, now(), '2026-11-17', 'bidding_closed');
     insert into public.bid_list_entry (
       association_id, bid_request_id, bid_list_version_id, position, candidate_id, bid_version_id)
     values ('00000000-0000-4000-8000-0000000000ac', '00000000-0000-4000-8000-00000000aca1',
             '00000000-0000-4000-8000-00000000acc1', 1, '00000000-0000-4000-8000-00000000acd1',
             '00000000-0000-4000-8000-00000000acb1') $$,
  'a Bid List version is prepared with its entries'
);
select throws_ok(
  $$ insert into public.bid_list_entry (
       association_id, bid_request_id, bid_list_version_id, position, candidate_id, bid_version_id)
     values ('00000000-0000-4000-8000-0000000000ac', '00000000-0000-4000-8000-00000000aca1',
             '00000000-0000-4000-8000-00000000acc1', 2, '00000000-0000-4000-8000-00000000acd2',
             '00000000-0000-4000-8000-00000000acb2') $$,
  '23503', null,
  'a Bid List lists only Bids on its own Bid Request'
);
select throws_ok(
  $$ insert into public.bid_list_version (id, association_id, bid_request_id, version, prepared_at, closed_on, cause)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000ac', '00000000-0000-4000-8000-00000000aca1', 2,
             now(), '2026-11-17', 'bid_corrected') $$,
  '23514', null,
  'a version a correction prepared names the Bid version that corrected it'
);
select throws_ok(
  $$ insert into public.bid_list_version (id, association_id, bid_request_id, version, prepared_at, closed_on, cause)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000ac', '00000000-0000-4000-8000-00000000aca1', 1,
             now(), '2026-11-18', 'bidding_closed') $$,
  '23505', null,
  'each Bid List version number is used once per Bid Request'
);

-- ---- Insert-only ----

select throws_ok(
  $$ update public.bidding_event set reason = 'Reworded.' $$,
  '42501', null,
  'an event cannot be changed'
);
select throws_ok(
  $$ delete from public.bidding_event $$,
  '42501', null,
  'an event cannot be deleted'
);
select throws_ok(
  $$ update public.bid_list_version set closed_on = '2026-11-01' $$,
  '42501', null,
  'a Bid List version cannot be changed'
);
select throws_ok(
  $$ delete from public.bid_list_entry $$,
  '42501', null,
  'a Bid List entry cannot be deleted'
);
select throws_ok(
  $$ truncate public.bid_list_version, public.bid_list_entry, public.bidding_event $$,
  '42501', null,
  'none of them can be truncated'
);

reset role;

select * from finish();
rollback;
