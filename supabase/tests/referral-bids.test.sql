-- ADR-0001 for Bids from Referrals (D-108, D-114, D-121): staff record a Bid only
-- through the logged function, only for a Candidate a Referral made, and only
-- while the Bid Request is Open. They read a Referral's Bids only through the
-- logged view of the Referral Request, and never another Candidate's. They open
-- a Referral's Bid file only through the logged function, and no other (D-244).
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(29);

-- Alpha's Open landscape Bid Request, with two Scope Lines and a Referral Request.
-- Caloosa, whom Dana added, has a Bid she recorded; Palmetto was referred.
insert into public.association (id, created_at, subdomain, demo, legal_name, display_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000064a1', now(), 'pgtap-referral-bids-a', false, 'Alpha Homeowners'' Association, Inc.',
   'Alpha', 'Lee', 'America/New_York');
insert into public.bid_request (id, association_id, created_at, title, scope, bid_due_on, desired_start_on,
  competitive_bids_required) values
  ('00000000-0000-4000-8000-0000000064a2', '00000000-0000-4000-8000-0000000064a1', now(), 'Alpha landscape',
   'Mowing and mulch.', current_date + 14, current_date + 60, 'yes');
insert into public.scope_line (id, association_id, bid_request_id, created_at, position, description) values
  ('00000000-0000-4000-8000-0000000064d1', '00000000-0000-4000-8000-0000000064a1', '00000000-0000-4000-8000-0000000064a2',
   now(), 1, 'Mowing'),
  ('00000000-0000-4000-8000-0000000064d2', '00000000-0000-4000-8000-0000000064a1', '00000000-0000-4000-8000-0000000064a2',
   now(), 2, 'Annual mulch');
insert into people."user" (id, name, email) values
  ('00000000-0000-4000-8000-0000000064c1', 'Dana Whitfield', 'dana@pgtap-referral-bids.test');
insert into public.referral_request (id, association_id, bid_request_id, requested_at, requested_by_id, requested_by_name,
  community_zip) values
  ('00000000-0000-4000-8000-0000000064aa', '00000000-0000-4000-8000-0000000064a1', '00000000-0000-4000-8000-0000000064a2',
   now(), '00000000-0000-4000-8000-0000000064c1', 'Dana Whitfield', '33913');
insert into public.candidate (id, association_id, bid_request_id, created_at, source, business_name) values
  ('00000000-0000-4000-8000-0000000064b1', '00000000-0000-4000-8000-0000000064a1', '00000000-0000-4000-8000-0000000064a2',
   now(), 'manager', 'Caloosa Turf & Tree Co.'),
  ('00000000-0000-4000-8000-0000000064b2', '00000000-0000-4000-8000-0000000064a1', '00000000-0000-4000-8000-0000000064a2',
   now(), 'referral', 'Palmetto Edge Landscaping');
-- Palmetto first said it was too busy, then sent a Bid after all (D-242).
update public.candidate set outcome = 'declined', declined_reason = 'Too busy this season'
where id = '00000000-0000-4000-8000-0000000064b2';
insert into public.referral (candidate_id, association_id, bid_request_id, referral_request_id, made_at, staff_id,
  staff_name, marketplace_id, services, approved_on) values
  ('00000000-0000-4000-8000-0000000064b2', '00000000-0000-4000-8000-0000000064a1', '00000000-0000-4000-8000-0000000064a2',
   '00000000-0000-4000-8000-0000000064aa', now(), '00000000-0000-4000-8000-0000000064e1', 'Sam Staff', 'MP-64',
   'Landscape maintenance', current_date);
insert into staff."user" (id, name, email) values
  ('00000000-0000-4000-8000-0000000064e1', 'Sam Staff', 'sam@pgtap-referral-bids.test');

-- Caloosa's Bid, as Dana recorded it: $61,500 a year.
insert into public.stored_file (id, association_id, storage_key, content_type, size_bytes, sha256, stored_at) values
  ('00000000-0000-4000-8000-0000000064f1', '00000000-0000-4000-8000-0000000064a1', 'pgtap-64/caloosa',
   'application/pdf', 10, repeat('a', 64), now());
insert into public.bid_version (id, association_id, bid_request_id, candidate_id, version, recorded_at, entered_by_kind,
  entered_by_id, entered_by_name, file_id, received_on, channel, amount_cents, price_basis, thirty_day_cancellation,
  general_liability, workers_comp) values
  ('00000000-0000-4000-8000-0000000064f2', '00000000-0000-4000-8000-0000000064a1', '00000000-0000-4000-8000-0000000064a2',
   '00000000-0000-4000-8000-0000000064b1', 1, now(), 'manager', '00000000-0000-4000-8000-0000000064c1', 'Dana Whitfield',
   '00000000-0000-4000-8000-0000000064f1', current_date, 'email', 6150000, 'per_year', 'yes', 'on_file', 'on_file');

-- The Incumbent's Bid, as Dana recorded it: $63,000 a year.
insert into public.candidate (id, association_id, bid_request_id, created_at, source, business_name) values
  ('00000000-0000-4000-8000-0000000064b3', '00000000-0000-4000-8000-0000000064a1', '00000000-0000-4000-8000-0000000064a2',
   now(), 'incumbent', 'Gulfline Grounds LLC');
insert into public.stored_file (id, association_id, storage_key, content_type, size_bytes, sha256, stored_at) values
  ('00000000-0000-4000-8000-0000000064f4', '00000000-0000-4000-8000-0000000064a1', 'pgtap-64/gulfline',
   'application/pdf', 10, repeat('c', 64), now());
insert into public.bid_version (id, association_id, bid_request_id, candidate_id, version, recorded_at, entered_by_kind,
  entered_by_id, entered_by_name, file_id, received_on, channel, amount_cents, price_basis, thirty_day_cancellation,
  general_liability, workers_comp) values
  ('00000000-0000-4000-8000-0000000064f5', '00000000-0000-4000-8000-0000000064a1', '00000000-0000-4000-8000-0000000064a2',
   '00000000-0000-4000-8000-0000000064b3', 1, now(), 'manager', '00000000-0000-4000-8000-0000000064c1', 'Dana Whitfield',
   '00000000-0000-4000-8000-0000000064f4', current_date, 'email', 6300000, 'per_year', 'yes', 'on_file', 'on_file');

grant usage on schema extensions to hoa_app, hoa_staff;

create function pg_temp.file(p_id uuid) returns jsonb language sql as $$
  select jsonb_build_object(
    'id', p_id, 'storageKey', 'pgtap-64/' || p_id::text, 'contentType', 'application/pdf',
    'sizeBytes', 10, 'sha256', repeat('b', 64), 'fileName', null
  )
$$;
-- Palmetto's Bid: $56,900 a year, mulch at extra cost.
create function pg_temp.bid(p_change jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object(
    'receivedOn', (now() at time zone 'America/New_York')::date, 'channel', 'email', 'amountCents', 5690000,
    'priceBasis', 'per_year', 'termMonths', 12, 'thirtyDayCancellation', 'yes', 'generalLiability', 'on_file',
    'workersComp', 'on_file'
  ) || p_change
$$;
create function pg_temp.marks(p_line uuid default '00000000-0000-4000-8000-0000000064d2') returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('scopeLineId', p_line, 'mark', 'extra_cost', 'note', '$58 per cubic yard'))
$$;
grant execute on function pg_temp.file(uuid), pg_temp.bid(jsonb), pg_temp.marks(uuid) to hoa_app, hoa_staff;

------------------------------------------------------------------------------
-- Staff read no Bid directly, and only staff record one.
------------------------------------------------------------------------------

set local role hoa_staff;

select throws_ok($$ select 1 from public.bid_version $$, '42501', null, 'staff cannot read Bids');
select throws_ok($$ select 1 from public.bid_scope_line_mark $$, '42501', null, 'or how a Bid marks the Scope Lines');
select throws_ok($$ select 1 from staff_console.referral_bid $$, '42501', null,
  'or their Referrals'' Bids without logging the view');
select throws_ok($$ select 1 from staff_console.referral_bid_mark $$, '42501', null, 'or those Bids'' marks');

reset role;
set local role hoa_app;
select throws_ok(
  $$ select staff_console.record_bid('00000000-0000-4000-8000-0000000064e1', now(), '00000000-0000-4000-8000-0000000064b2',
       1, pg_temp.file(gen_random_uuid()), pg_temp.bid(), pg_temp.marks()) $$,
  '42501', null,
  'the Workspace role cannot record a Bid as staff'
);
reset role;

------------------------------------------------------------------------------
-- Only for a Candidate a Referral made, and only by the rules.
------------------------------------------------------------------------------

set local role hoa_staff;

select throws_ok(
  $$ select staff_console.record_bid('00000000-0000-4000-8000-0000000064e1', now(), '00000000-0000-4000-8000-0000000064b1',
       2, pg_temp.file(gen_random_uuid()), pg_temp.bid('{"reason": "Revised"}'), pg_temp.marks()) $$,
  'P0002', 'There is no such Referral',
  'staff record nothing for a Candidate the Manager added'
);
select throws_ok(
  $$ select staff_console.record_bid('00000000-0000-4000-8000-0000000064c1', now(), '00000000-0000-4000-8000-0000000064b2',
       1, pg_temp.file(gen_random_uuid()), pg_temp.bid(), pg_temp.marks()) $$,
  '42501', 'Only Mercurius Staff act in the Staff Console',
  'only a staff member records one'
);
select throws_ok(
  $$ select staff_console.record_bid('00000000-0000-4000-8000-0000000064e1', now(), '00000000-0000-4000-8000-0000000064b2',
       2, pg_temp.file(gen_random_uuid()), pg_temp.bid('{"reason": "Revised"}'), pg_temp.marks()) $$,
  '23505', null,
  'a version that isn''t the next is refused'
);
select throws_ok(
  $$ select staff_console.record_bid('00000000-0000-4000-8000-0000000064e1', now(), '00000000-0000-4000-8000-0000000064b2',
       1, pg_temp.file(gen_random_uuid()),
       pg_temp.bid(jsonb_build_object('receivedOn', (now() at time zone 'America/New_York')::date + 1)), pg_temp.marks()) $$,
  '23514', 'The date received can''t be after today',
  'a Bid received after today, on the Association''s calendar, is refused'
);
select throws_ok(
  $$ select staff_console.record_bid('00000000-0000-4000-8000-0000000064e1', now(), '00000000-0000-4000-8000-0000000064b2',
       1, pg_temp.file(gen_random_uuid()), pg_temp.bid(), pg_temp.marks(gen_random_uuid())) $$,
  '23514', 'A Scope Line marked on this Bid is not on the Bid Request. Reload the page',
  'a Scope Line from elsewhere is refused'
);
select throws_ok(
  $$ select staff_console.record_bid('00000000-0000-4000-8000-0000000064e1', now(), '00000000-0000-4000-8000-0000000064b2',
       1, null, pg_temp.bid(), pg_temp.marks()) $$,
  '23514', 'Attach the original file of the Bid',
  'the first version has a file'
);

select lives_ok(
  $$ select staff_console.record_bid('00000000-0000-4000-8000-0000000064e1', now(), '00000000-0000-4000-8000-0000000064b2',
       1, pg_temp.file('00000000-0000-4000-8000-0000000064f3'), pg_temp.bid(), pg_temp.marks()) $$,
  'staff record a Referral''s Bid'
);
select throws_ok(
  $$ select staff_console.record_bid('00000000-0000-4000-8000-0000000064e1', now(), '00000000-0000-4000-8000-0000000064b2',
       2, null, pg_temp.bid(jsonb_build_object('amountCents', 5420000)), pg_temp.marks()) $$,
  '23514', 'Give the reason for version 2 of this Bid',
  'a later version gives its reason'
);
select lives_ok(
  $$ select staff_console.record_bid('00000000-0000-4000-8000-0000000064e1', now(), '00000000-0000-4000-8000-0000000064b2',
       2, null, pg_temp.bid(jsonb_build_object('amountCents', 5420000, 'reason', 'Revised after site walk')),
       pg_temp.marks()) $$,
  'and its next version, keeping the file'
);

reset role;

select results_eq(
  $$ select version::integer, entered_by_kind, entered_by_name, amount_cents, file_id, reason
     from public.bid_version where candidate_id = '00000000-0000-4000-8000-0000000064b2' order by version $$,
  $$ values
       (1, 'staff', 'Sam Staff', 5690000::bigint, '00000000-0000-4000-8000-0000000064f3'::uuid, null::text),
       (2, 'staff', 'Sam Staff', 5420000::bigint, '00000000-0000-4000-8000-0000000064f3'::uuid, 'Revised after site walk') $$,
  'each version records who entered it, and version 2 keeps version 1''s file'
);
select results_eq(
  $$ select l.description, m.mark::text, m.note
     from public.bid_scope_line_mark m join public.scope_line l on l.id = m.scope_line_id
     join public.bid_version v on v.id = m.bid_version_id
     where v.candidate_id = '00000000-0000-4000-8000-0000000064b2' and v.version = 1 order by l.position $$,
  $$ values ('Mowing', 'not_stated', null::text), ('Annual mulch', 'extra_cost', '$58 per cubic yard') $$,
  'every current Scope Line is marked, not stated when left out'
);
select is(
  (select outcome::text from public.candidate where id = '00000000-0000-4000-8000-0000000064b2'),
  'bid_received',
  'the Candidate has its Bid received'
);
select is(
  (select declined_reason from public.candidate where id = '00000000-0000-4000-8000-0000000064b2'),
  null,
  'and the reason it gave when it declined goes with declined'
);
select is(
  (select count(*)::integer from public.audit_log
   where association_id = '00000000-0000-4000-8000-0000000064a1' and command = 'bid_request.record_bid'
     and actor_kind = 'staff' and actor_name = 'Sam Staff'),
  2,
  'each is logged as Mercurius activity'
);

------------------------------------------------------------------------------
-- Staff see their own Referral's Bid, never another Candidate's.
------------------------------------------------------------------------------

set local role hoa_staff;

select is(
  (select jsonb_path_query_array(
     staff_console.open_referral_request('00000000-0000-4000-8000-0000000064e1', now(), '00000000-0000-4000-8000-0000000064aa'),
     '$.referrals_made[*].bids[*].amount_cents')),
  '[5690000, 5420000]'::jsonb,
  'staff see only the referred Candidate''s Bid versions'
);
select ok(
  staff_console.open_referral_request('00000000-0000-4000-8000-0000000064e1', now(), '00000000-0000-4000-8000-0000000064aa')::text
    not like '%6150000%',
  'and nothing of Caloosa''s Bid'
);

reset role;

------------------------------------------------------------------------------
-- Staff open their own Referral's Bid file, logged, and no other (D-244).
------------------------------------------------------------------------------

-- Palmetto's version 1, which the staff role can't look up itself.
select set_config('pgtap.palmetto_v1', id::text, true)
from public.bid_version where candidate_id = '00000000-0000-4000-8000-0000000064b2' and version = 1;

set local role hoa_app;
select throws_ok(
  $$ select * from staff_console.open_referral_bid_file('00000000-0000-4000-8000-0000000064e1', now(),
       current_setting('pgtap.palmetto_v1')::uuid) $$,
  '42501', null,
  'the Workspace role cannot open a Bid file as staff'
);
reset role;

set local role hoa_staff;
select results_eq(
  $$ select file_id, association_id, storage_key, content_type
     from staff_console.open_referral_bid_file('00000000-0000-4000-8000-0000000064e1', now(),
       current_setting('pgtap.palmetto_v1')::uuid) $$,
  $$ values ('00000000-0000-4000-8000-0000000064f3'::uuid, '00000000-0000-4000-8000-0000000064a1'::uuid,
       'pgtap-64/00000000-0000-4000-8000-0000000064f3', 'application/pdf') $$,
  'staff open the file of their own Referral''s Bid'
);
select throws_ok(
  $$ select * from staff_console.open_referral_bid_file('00000000-0000-4000-8000-0000000064e1', now(),
       '00000000-0000-4000-8000-0000000064f2') $$,
  'P0002', 'There is no such Bid from a Referral',
  'never the file of a Bid on a Candidate the Manager added'
);
select throws_ok(
  $$ select * from staff_console.open_referral_bid_file('00000000-0000-4000-8000-0000000064e1', now(),
       '00000000-0000-4000-8000-0000000064f5') $$,
  'P0002', 'There is no such Bid from a Referral',
  'or the Incumbent''s'
);
select throws_ok(
  $$ select * from staff_console.open_referral_bid_file('00000000-0000-4000-8000-0000000064c1', now(),
       current_setting('pgtap.palmetto_v1')::uuid) $$,
  '42501', 'Only Mercurius Staff act in the Staff Console',
  'only a staff member opens one'
);
reset role;

select results_eq(
  $$ select actor_name, detail ->> 'businessName', detail ->> 'title', (detail ->> 'version')::integer,
       (detail ->> 'fileId')::uuid
     from public.audit_log
     where association_id = '00000000-0000-4000-8000-0000000064a1' and command = 'bid_request.open_bid_file' $$,
  $$ values ('Sam Staff', 'Palmetto Edge Landscaping', 'Alpha landscape', 1, '00000000-0000-4000-8000-0000000064f3'::uuid) $$,
  'the opening is logged once as Mercurius activity, and the refusals not at all'
);

------------------------------------------------------------------------------
-- Nothing after close.
------------------------------------------------------------------------------

update public.bid_request set state = 'bidding_closed' where id = '00000000-0000-4000-8000-0000000064a2';

set local role hoa_staff;
select throws_ok(
  $$ select staff_console.record_bid('00000000-0000-4000-8000-0000000064e1', now(), '00000000-0000-4000-8000-0000000064b2',
       3, null, pg_temp.bid('{"reason": "Corrects the term"}'), pg_temp.marks()) $$,
  '23514', 'Mercurius Staff record Bids only while the Bid Request is Open. The Manager records any correction',
  'staff record nothing after close'
);
reset role;

-- Staff still see their own Referrals once the Bid Request is Cancelled (D-103).
update public.bid_request set state = 'cancelled' where id = '00000000-0000-4000-8000-0000000064a2';

set local role hoa_staff;
select is(
  (select file_id from staff_console.open_referral_bid_file('00000000-0000-4000-8000-0000000064e1', now(),
     current_setting('pgtap.palmetto_v1')::uuid)),
  '00000000-0000-4000-8000-0000000064f3'::uuid,
  'and open the file of their own Referral''s Bid after it is Cancelled'
);
reset role;

select * from finish();
rollback;
