-- The Referral Fee ledger (D-029, D-113, D-152, D-190; L-10): an entry opens owed
-- when a referred Selection's Contract is attached, follows corrections of the
-- first-year value while owed and nothing after a renewal, and opens for nothing
-- else. Only the Staff Console reads it, it moves only through the logged
-- function, and nothing in it is ever changed or deleted.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(25);

-- Alpha's landscape Bid Request: Caloosa, whom Dana added, and Palmetto, referred
-- after accepting terms at 7.25%. The Board selected Palmetto at $54,200.
insert into public.association (id, created_at, subdomain, demo, legal_name, display_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000065a1', now(), 'pgtap-referral-fees-a', false, 'Alpha Homeowners'' Association, Inc.',
   'Alpha', 'Lee', 'America/New_York');
insert into public.bid_request (id, association_id, created_at, title, scope, bid_due_on, desired_start_on,
  competitive_bids_required, state) values
  ('00000000-0000-4000-8000-0000000065a2', '00000000-0000-4000-8000-0000000065a1', now(), 'Alpha landscape',
   'Mowing and mulch.', current_date + 14, current_date + 60, 'yes', 'selected'),
  ('00000000-0000-4000-8000-0000000065a3', '00000000-0000-4000-8000-0000000065a1', now(), 'Alpha pool',
   'Pool service.', current_date + 14, current_date + 60, 'yes', 'selected');
insert into people."user" (id, name, email) values
  ('00000000-0000-4000-8000-0000000065c1', 'Dana Whitfield', 'dana@pgtap-referral-fees.test');
insert into staff."user" (id, name, email) values
  ('00000000-0000-4000-8000-0000000065e1', 'Sam Staff', 'sam@pgtap-referral-fees.test');
insert into public.referral_request (id, association_id, bid_request_id, requested_at, requested_by_id, requested_by_name,
  community_zip) values
  ('00000000-0000-4000-8000-0000000065aa', '00000000-0000-4000-8000-0000000065a1', '00000000-0000-4000-8000-0000000065a2',
   now(), '00000000-0000-4000-8000-0000000065c1', 'Dana Whitfield', '33913');
insert into public.candidate (id, association_id, bid_request_id, created_at, source, business_name) values
  ('00000000-0000-4000-8000-0000000065b1', '00000000-0000-4000-8000-0000000065a1', '00000000-0000-4000-8000-0000000065a3',
   now(), 'manager', 'Caloosa Pools'),
  ('00000000-0000-4000-8000-0000000065b2', '00000000-0000-4000-8000-0000000065a1', '00000000-0000-4000-8000-0000000065a2',
   now(), 'referral', 'Palmetto Edge Landscaping');
insert into public.referral (candidate_id, association_id, bid_request_id, referral_request_id, made_at, staff_id,
  staff_name, marketplace_id, services, approved_on) values
  ('00000000-0000-4000-8000-0000000065b2', '00000000-0000-4000-8000-0000000065a1', '00000000-0000-4000-8000-0000000065a2',
   '00000000-0000-4000-8000-0000000065aa', now(), '00000000-0000-4000-8000-0000000065e1', 'Sam Staff', 'MP-65',
   'Landscape maintenance', current_date);

-- The Mercurius side of the Referral: the Vendor, its terms, its acceptance and the check.
insert into mercurius.stored_file (id, storage_key, content_type, size_bytes, sha256, stored_at) values
  ('00000000-0000-4000-8000-0000000065f1', 'mercurius/00000000-0000-4000-8000-0000000065f1', 'application/pdf', 10,
   repeat('a', 64), now()),
  ('00000000-0000-4000-8000-0000000065f2', 'mercurius/00000000-0000-4000-8000-0000000065f2', 'application/pdf', 10,
   repeat('b', 64), now());
insert into mercurius.vendor (id, marketplace_id, demo, created_at, created_by_id, created_by_name) values
  ('00000000-0000-4000-8000-0000000065d1', 'MP-65', false, now(), '00000000-0000-4000-8000-0000000065e1', 'Sam Staff');
insert into mercurius.vendor_details (vendor_id, recorded_at, staff_id, staff_name, business_name, contact_name, email,
  phone, services) values
  ('00000000-0000-4000-8000-0000000065d1', now(), '00000000-0000-4000-8000-0000000065e1', 'Sam Staff',
   'Palmetto Edge Landscaping', 'Marisol Vega', 'bids@palmetto.example.com', '(239) 555-0152', 'Landscape maintenance');
insert into mercurius.referral_terms (id, demo, label, effective_on, rate_basis_points, document_file_id, published_at,
  staff_id, staff_name) values
  ('00000000-0000-4000-8000-0000000065d2', false, 'pgTAP 65 terms', current_date - 10, 725,
   '00000000-0000-4000-8000-0000000065f1', now(), '00000000-0000-4000-8000-0000000065e1', 'Sam Staff');
insert into mercurius.referral_terms_acceptance (id, vendor_id, demo, terms_id, accepted_on, signer_name, signer_title,
  method, file_id, recorded_at, staff_id, staff_name) values
  ('00000000-0000-4000-8000-0000000065d3', '00000000-0000-4000-8000-0000000065d1', false,
   '00000000-0000-4000-8000-0000000065d2', current_date - 5, 'Marisol Vega', 'President', 'signed_copy',
   '00000000-0000-4000-8000-0000000065f2', now(), '00000000-0000-4000-8000-0000000065e1', 'Sam Staff');
insert into mercurius.referral_check (candidate_id, association_id, referral_request_id, vendor_id, demo,
  vendor_details_id, checked_at, checked_on, staff_id, staff_name, marketplace_active, checklist_current,
  licence_expires_on, insurance_expires_on, terms_id, acceptance_id) values
  ('00000000-0000-4000-8000-0000000065b2', '00000000-0000-4000-8000-0000000065a1', '00000000-0000-4000-8000-0000000065aa',
   '00000000-0000-4000-8000-0000000065d1', false,
   (select id from mercurius.vendor_details where vendor_id = '00000000-0000-4000-8000-0000000065d1'),
   now(), current_date, '00000000-0000-4000-8000-0000000065e1', 'Sam Staff', true, true,
   current_date + 400, current_date + 300, '00000000-0000-4000-8000-0000000065d2', '00000000-0000-4000-8000-0000000065d3');

-- Each Candidate's Bid, and the Selections: Palmetto on the landscape request, Caloosa on the pool one.
insert into public.stored_file (id, association_id, storage_key, content_type, size_bytes, sha256, stored_at) values
  ('00000000-0000-4000-8000-0000000065f3', '00000000-0000-4000-8000-0000000065a1', 'pgtap-65/bid',
   'application/pdf', 10, repeat('c', 64), now()),
  ('00000000-0000-4000-8000-0000000065f4', '00000000-0000-4000-8000-0000000065a1', 'pgtap-65/signed',
   'application/pdf', 10, repeat('d', 64), now());
insert into public.bid_version (id, association_id, bid_request_id, candidate_id, version, recorded_at, entered_by_kind,
  entered_by_id, entered_by_name, file_id, received_on, channel, amount_cents, price_basis, thirty_day_cancellation,
  general_liability, workers_comp) values
  ('00000000-0000-4000-8000-000000006511', '00000000-0000-4000-8000-0000000065a1', '00000000-0000-4000-8000-0000000065a2',
   '00000000-0000-4000-8000-0000000065b2', 1, now(), 'manager', '00000000-0000-4000-8000-0000000065c1', 'Dana Whitfield',
   '00000000-0000-4000-8000-0000000065f3', current_date, 'email', 5420000, 'per_year', 'yes', 'on_file', 'on_file'),
  ('00000000-0000-4000-8000-000000006512', '00000000-0000-4000-8000-0000000065a1', '00000000-0000-4000-8000-0000000065a3',
   '00000000-0000-4000-8000-0000000065b1', 1, now(), 'manager', '00000000-0000-4000-8000-0000000065c1', 'Dana Whitfield',
   '00000000-0000-4000-8000-0000000065f3', current_date, 'email', 1800000, 'per_year', 'yes', 'on_file', 'on_file');
insert into public.selection (id, association_id, bid_request_id, recorded_at, candidate_id, bid_version_id, meeting_on,
  first_year_value_cents, recorded_by_id, recorded_by_name) values
  ('00000000-0000-4000-8000-000000006521', '00000000-0000-4000-8000-0000000065a1', '00000000-0000-4000-8000-0000000065a2',
   now(), '00000000-0000-4000-8000-0000000065b2', '00000000-0000-4000-8000-000000006511', current_date, 5420000,
   '00000000-0000-4000-8000-0000000065c1', 'Dana Whitfield'),
  ('00000000-0000-4000-8000-000000006522', '00000000-0000-4000-8000-0000000065a1', '00000000-0000-4000-8000-0000000065a3',
   now(), '00000000-0000-4000-8000-0000000065b1', '00000000-0000-4000-8000-000000006512', current_date, 1800000,
   '00000000-0000-4000-8000-0000000065c1', 'Dana Whitfield');

-- A Contract version as the Manager records it.
create function pg_temp.contract_version(p_contract uuid, p_version integer, p_change text, p_value bigint,
  p_party text default 'Palmetto Edge Landscaping') returns void language sql as $$
  insert into public.contract_version (id, association_id, contract_id, version, change, party, subject, signed_on,
    starts_on, ends_on, first_year_value_cents, thirty_day_cancellation, director_officer_interest, conflict_of_interest,
    signed_file_id, signed_has_text_layer, signed_is_tagged, authorising_director, recorded_at, recorded_by_id,
    recorded_by_name)
  values (gen_random_uuid(), '00000000-0000-4000-8000-0000000065a1', p_contract, p_version,
    p_change::public.contract_change, p_party, 'Landscape maintenance', current_date, current_date + 30,
    current_date + 394 + 365 * (p_change = 'renewed')::integer, p_value, true, false, false,
    '00000000-0000-4000-8000-0000000065f4', true, true, case when p_change = 'renewed' then 'Ruth Alvarez' end, now(),
    '00000000-0000-4000-8000-0000000065c1', 'Dana Whitfield')
$$;

create function pg_temp.entry() returns mercurius.referral_fee_entry language sql as $$
  select * from mercurius.referral_fee_entry where contract_id = '00000000-0000-4000-8000-000000006531'
$$;

------------------------------------------------------------------------------
-- Opening an entry: only for a referred Selection's Contract.
------------------------------------------------------------------------------

insert into public.contract (id, association_id, created_at, selection_id) values
  ('00000000-0000-4000-8000-000000006531', '00000000-0000-4000-8000-0000000065a1', now(),
   '00000000-0000-4000-8000-000000006521'),
  ('00000000-0000-4000-8000-000000006532', '00000000-0000-4000-8000-0000000065a1', now(),
   '00000000-0000-4000-8000-000000006522'),
  ('00000000-0000-4000-8000-000000006533', '00000000-0000-4000-8000-0000000065a1', now(), null);

select throws_ok(
  $$ select pg_temp.contract_version('00000000-0000-4000-8000-000000006531', 1, 'entered', null) $$,
  '23514', 'The first-year value is required for a Contract from a Bid Request',
  'a referred Selection''s Contract needs its first-year value'
);
select pg_temp.contract_version('00000000-0000-4000-8000-000000006531', 1, 'entered', 5420000);
select pg_temp.contract_version('00000000-0000-4000-8000-000000006532', 1, 'entered', 1800000, 'Caloosa Pools');
select pg_temp.contract_version('00000000-0000-4000-8000-000000006533', 1, 'entered', null, 'Lakeside Management');

select results_eq(
  $$ select status, rate_basis_points, first_year_value_cents, business_name, marketplace_id, association_name,
       bid_request_title, values_recorded, demo from pg_temp.entry() $$,
  $$ values ('owed', 725, 5420000::bigint, 'Palmetto Edge Landscaping', 'MP-65', 'Alpha', 'Alpha landscape', 1, false) $$,
  'the referred Selection''s Contract opens an entry, owed, at the accepted terms'' rate and the first-year value'
);
select is(
  (select count(*)::integer from mercurius.referral_fee where association_id = '00000000-0000-4000-8000-0000000065a1'),
  1,
  'none opens for a Candidate the Manager added, nor for a Contract entered directly'
);
select is(
  (select actor_name || ' ' || command || ' ' || (detail ->> 'rateBasisPoints') from mercurius.audit_log
   where detail ->> 'feeId' = (pg_temp.entry()).id::text),
  'Dana Whitfield referral_fee.open 725',
  'its opening is logged on the Mercurius side, as the Manager''s doing'
);
select is(
  (select count(*)::integer from public.audit_log where association_id = '00000000-0000-4000-8000-0000000065a1'
   and command like 'referral_fee%'),
  0,
  'and never as the Association''s Mercurius activity'
);

------------------------------------------------------------------------------
-- Recalculating while owed; nothing from a renewal on.
------------------------------------------------------------------------------

select pg_temp.contract_version('00000000-0000-4000-8000-000000006531', 2, 'corrected', 5420000);
select is((pg_temp.entry()).values_recorded, 1, 'a correction that keeps the value records nothing');
select pg_temp.contract_version('00000000-0000-4000-8000-000000006531', 3, 'corrected', 5600000);
select results_eq(
  $$ select first_year_value_cents, value_contract_version, values_recorded from pg_temp.entry() $$,
  $$ values (5600000::bigint, 3, 2) $$,
  'a corrected value is recalculated while owed'
);
select throws_ok(
  $$ select pg_temp.contract_version('00000000-0000-4000-8000-000000006531', 4, 'corrected', null) $$,
  '23514', 'The first-year value is required for a Contract from a Bid Request',
  'the value can''t be taken away'
);
select pg_temp.contract_version('00000000-0000-4000-8000-000000006531', 4, 'renewed', 5800000);
select pg_temp.contract_version('00000000-0000-4000-8000-000000006531', 5, 'corrected', 5900000);
select results_eq(
  $$ select first_year_value_cents, values_recorded from pg_temp.entry() $$,
  $$ values (5600000::bigint, 2) $$,
  'a renewal, and a correction after it, leave the fee as it was'
);

------------------------------------------------------------------------------
-- Only the Staff Console reads it.
------------------------------------------------------------------------------

create temporary table fee as select id from mercurius.referral_fee_entry
  where contract_id = '00000000-0000-4000-8000-000000006531';
grant select on fee to hoa_app, hoa_staff;
grant usage on schema extensions to hoa_app, hoa_staff;

set local role hoa_app;
select throws_ok($$ select 1 from mercurius.referral_fee $$, '42501', null, 'the Workspace role can''t read entries');
select throws_ok($$ select 1 from mercurius.referral_fee_entry $$, '42501', null, 'or the ledger');
select throws_ok($$ select 1 from mercurius.referral_fee_value $$, '42501', null, 'or the values');
select throws_ok(
  $$ select staff_console.move_referral_fee('00000000-0000-4000-8000-0000000065e1', now(), (select id from fee),
       'written_off', '{"reason": "No"}') $$,
  '42501', null,
  'or move one'
);
reset role;

------------------------------------------------------------------------------
-- Moving it: only through the logged function, and only in order.
------------------------------------------------------------------------------

set local role hoa_staff;
select is((select status from mercurius.referral_fee_entry where id = (select id from fee)), 'owed', 'staff read the ledger');
select throws_ok(
  $$ insert into mercurius.referral_fee_status (fee_id, status, paid_on, recorded_at, staff_id, staff_name)
     values ((select id from fee), 'paid', current_date, now(), '00000000-0000-4000-8000-0000000065e1', 'Sam Staff') $$,
  '42501', null,
  'staff write nothing directly'
);
select throws_ok(
  $$ select staff_console.move_referral_fee('00000000-0000-4000-8000-0000000065e1', now(), (select id from fee),
       'paid', jsonb_build_object('paidOn', current_date)) $$,
  '23514', 'Only an invoiced fee can be marked paid',
  'a fee is paid only once invoiced'
);
select throws_ok(
  $$ select staff_console.move_referral_fee('00000000-0000-4000-8000-0000000065e1', now(), (select id from fee),
       'invoiced', jsonb_build_object('invoicedOn', (now() at time zone 'America/New_York')::date + 1, 'reference', 'INV-1')) $$,
  '23514', 'The invoice date can''t be in the future',
  'an invoice isn''t dated in the future'
);
select throws_ok(
  $$ select staff_console.move_referral_fee('00000000-0000-4000-8000-0000000065c1', now(), (select id from fee),
       'invoiced', jsonb_build_object('invoicedOn', (now() at time zone 'America/New_York')::date, 'reference', 'INV-1')) $$,
  '42501', 'Only Mercurius Staff act in the Staff Console',
  'only a staff member moves one'
);
select lives_ok(
  $$ select staff_console.move_referral_fee('00000000-0000-4000-8000-0000000065e1', now(), (select id from fee),
       'invoiced', jsonb_build_object('invoicedOn', (now() at time zone 'America/New_York')::date, 'reference', ' INV-1 ')) $$,
  'staff invoice an owed fee'
);
select lives_ok(
  $$ select staff_console.move_referral_fee('00000000-0000-4000-8000-0000000065e1', now(), (select id from fee),
       'paid', jsonb_build_object('paidOn', (now() at time zone 'America/New_York')::date)) $$,
  'and mark it paid'
);
select throws_ok(
  $$ select staff_console.move_referral_fee('00000000-0000-4000-8000-0000000065e1', now(), (select id from fee),
       'written_off', '{"reason": "Too late"}') $$,
  '23514', 'Only an owed or invoiced fee can be Written off',
  'a paid fee isn''t Written off'
);
reset role;

select results_eq(
  $$ select status, invoice_reference, paid_on is not null from mercurius.referral_fee_entry where id = (select id from fee) $$,
  $$ values ('paid', 'INV-1', true) $$,
  'the entry stands paid, with its invoice'
);
select results_eq(
  $$ select command, actor_name from mercurius.audit_log where detail ->> 'feeId' = (select id from fee)::text order by id $$,
  $$ values ('referral_fee.open', 'Dana Whitfield'), ('referral_fee.recalculate', 'Dana Whitfield'),
       ('referral_fee.invoice', 'Sam Staff'), ('referral_fee.pay', 'Sam Staff') $$,
  'every change is logged'
);

------------------------------------------------------------------------------
-- Nothing is ever changed or deleted.
------------------------------------------------------------------------------

select throws_ok($$ update mercurius.referral_fee set business_name = 'Other' $$, '42501', null, 'an entry is never changed');
select throws_ok($$ delete from mercurius.referral_fee_status $$, '42501', null, 'nor a move deleted');

select * from finish();
rollback;
