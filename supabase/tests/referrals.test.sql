-- ADR-0001 for Referrals (D-105 to D-107, D-114, D-121): staff make a Referral only
-- through the logged function, which refuses a Vendor already a Candidate without
-- naming the Candidate it matched. The check is kept on the Mercurius side, out of
-- the Workspace role's reach. Staff see their own Referral's outcome, never the
-- Vendor the Board selected instead.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(33);

-- Alpha's Open landscape Bid Request has a Referral Request from Dana, its
-- Manager, and one Candidate she added: Caloosa.
insert into public.association (id, created_at, subdomain, demo, legal_name, display_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000063a1', now(), 'pgtap-referrals-a', false, 'Alpha Homeowners'' Association, Inc.',
   'Alpha', 'Lee', 'America/New_York');
insert into public.bid_request (id, association_id, created_at, title, scope, bid_due_on, desired_start_on,
  competitive_bids_required) values
  ('00000000-0000-4000-8000-0000000063a2', '00000000-0000-4000-8000-0000000063a1', now(), 'Alpha landscape',
   'Mowing and mulch.', current_date + 14, current_date + 60, 'yes');
insert into people."user" (id, name, email) values
  ('00000000-0000-4000-8000-0000000063c1', 'Dana Whitfield', 'dana@pgtap-referrals.test');
insert into public.manager_role (association_id, person_id, granted_at) values
  ('00000000-0000-4000-8000-0000000063a1', '00000000-0000-4000-8000-0000000063c1', now());
insert into public.referral_request (id, association_id, bid_request_id, requested_at, requested_by_id, requested_by_name,
  community_zip) values
  ('00000000-0000-4000-8000-0000000063aa', '00000000-0000-4000-8000-0000000063a1', '00000000-0000-4000-8000-0000000063a2',
   now(), '00000000-0000-4000-8000-0000000063c1', 'Dana Whitfield', '33913');
insert into public.candidate (id, association_id, bid_request_id, created_at, source, business_name, phone) values
  ('00000000-0000-4000-8000-0000000063b1', '00000000-0000-4000-8000-0000000063a1', '00000000-0000-4000-8000-0000000063a2',
   now(), 'manager', 'Caloosa Turf & Tree Co.', '(239) 555-0186');
insert into staff."user" (id, name, email) values
  ('00000000-0000-4000-8000-0000000063e1', 'Sam Staff', 'sam@pgtap-referrals.test');

grant usage on schema extensions to hoa_app, hoa_staff;

create function pg_temp.file(p_id uuid) returns jsonb language sql as $$
  select jsonb_build_object(
    'id', p_id, 'storageKey', 'mercurius/' || p_id::text, 'contentType', 'application/pdf',
    'sizeBytes', 10, 'sha256', repeat('a', 64), 'fileName', 'terms.pdf'
  )
$$;
create function pg_temp.details(p_name text, p_email text, p_phone text) returns jsonb language sql as $$
  select jsonb_build_object(
    'businessName', p_name, 'contactName', 'Lee Owner', 'email', p_email,
    'phone', p_phone, 'website', null, 'services', 'Landscape maintenance'
  )
$$;
create function pg_temp.today() returns date language sql as $$ select (now() at time zone 'America/New_York')::date $$;
-- What the Staff Console sends once its own checks pass.
create function pg_temp.checked(p_acceptance uuid, p_change jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object(
    'marketplaceActive', true, 'checklistCurrent', true,
    'licenceExpiresOn', pg_temp.today() + 400, 'insuranceExpiresOn', pg_temp.today() + 300,
    'termsId', '00000000-0000-4000-8000-0000000063d1', 'acceptanceId', p_acceptance, 'warnings', '[]'::jsonb
  ) || p_change
$$;
create function pg_temp.introduction(p_manager text default 'dana@pgtap-referrals.test') returns jsonb language sql as $$
  select jsonb_build_object('managerEmail', p_manager, 'withheld', false, 'subject', 'Introduction', 'body', 'Dear Lee,')
$$;
create function pg_temp.details_id(p_vendor uuid) returns bigint language sql as $$
  select max(id) from mercurius.vendor_details where vendor_id = p_vendor
$$;
grant execute on function pg_temp.file(uuid), pg_temp.details(text, text, text), pg_temp.today(),
  pg_temp.checked(uuid, jsonb), pg_temp.introduction(text), pg_temp.details_id(uuid) to hoa_app, hoa_staff;

------------------------------------------------------------------------------
-- Staff record the terms and three Vendors: Palmetto and Gulfline accepted, Third
-- not; Gulfline's phone is Caloosa's.
------------------------------------------------------------------------------

set local role hoa_staff;

do $$
begin
  perform staff_console.publish_referral_terms('00000000-0000-4000-8000-0000000063e1', now(),
    '00000000-0000-4000-8000-0000000063d1', 'pgTAP terms 63', pg_temp.today(), 500, pg_temp.file(gen_random_uuid()));
  perform staff_console.add_vendor('00000000-0000-4000-8000-0000000063e1', now(), '00000000-0000-4000-8000-0000000063f1',
    'MP-63-1', pg_temp.details('Palmetto Edge Landscaping', 'bids@palmetto.pgtap.test', '(239) 555-0152'));
  perform staff_console.add_vendor('00000000-0000-4000-8000-0000000063e1', now(), '00000000-0000-4000-8000-0000000063f2',
    'MP-63-2', pg_temp.details('Gulfline Grounds', 'office@gulfline.pgtap.test', '239.555.0186'));
  perform staff_console.add_vendor('00000000-0000-4000-8000-0000000063e1', now(), '00000000-0000-4000-8000-0000000063f3',
    'MP-63-3', pg_temp.details('Third Lawn Co.', 'third@pgtap.test', '(239) 555-0199'));
  perform staff_console.record_terms_acceptance('00000000-0000-4000-8000-0000000063e1', now(),
    '00000000-0000-4000-8000-0000000063c5'::uuid, '00000000-0000-4000-8000-0000000063f1',
    jsonb_build_object('termsId', '00000000-0000-4000-8000-0000000063d1', 'acceptedOn', pg_temp.today(),
      'signerName', 'Lee Owner', 'signerTitle', 'Owner', 'method', 'signed_copy'),
    pg_temp.file(gen_random_uuid()));
  perform staff_console.record_terms_acceptance('00000000-0000-4000-8000-0000000063e1', now(),
    '00000000-0000-4000-8000-0000000063c6'::uuid, '00000000-0000-4000-8000-0000000063f2',
    jsonb_build_object('termsId', '00000000-0000-4000-8000-0000000063d1', 'acceptedOn', pg_temp.today(),
      'signerName', 'Lee Owner', 'signerTitle', 'Owner', 'method', 'signed_copy'),
    pg_temp.file(gen_random_uuid()));
end
$$;

------------------------------------------------------------------------------
-- Staff refer only through the function.
------------------------------------------------------------------------------

select throws_ok($$ select 1 from public.candidate $$, '42501', null, 'staff cannot read Candidates');
select throws_ok($$ select 1 from public.referral $$, '42501', null, 'or Referrals');
select throws_ok($$ select 1 from public.selection $$, '42501', null, 'or Selections');
select throws_ok($$ select 1 from public.bid_version $$, '42501', null, 'or Bids');
select throws_ok($$ select 1 from staff_console.referral_made $$, '42501', null,
  'or their Referrals'' outcomes without logging the view');
select throws_ok($$ select 1 from staff_console.referral_bid $$, '42501', null, 'or their Bids');
select throws_ok(
  $$ insert into mercurius.referral_check (candidate_id, association_id, referral_request_id, vendor_id, demo,
       vendor_details_id, checked_at, checked_on, staff_id, staff_name, marketplace_active, checklist_current,
       licence_expires_on, insurance_expires_on, terms_id, acceptance_id)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000063a1', '00000000-0000-4000-8000-0000000063aa',
       '00000000-0000-4000-8000-0000000063f1', false, 1, now(), current_date, gen_random_uuid(), 'Sam', true, true,
       current_date, current_date, gen_random_uuid(), gen_random_uuid()) $$,
  '42501', null,
  'and never write a check directly'
);

select throws_ok(
  $$ select * from staff_console.make_referral('00000000-0000-4000-8000-0000000063e1', now(),
       '00000000-0000-4000-8000-0000000063aa', '00000000-0000-4000-8000-0000000063f2',
       pg_temp.details_id('00000000-0000-4000-8000-0000000063f2'), pg_temp.checked('00000000-0000-4000-8000-0000000063c6'),
       pg_temp.introduction()) $$,
  '23505', 'This Vendor is already a Candidate on this Bid Request',
  'a Vendor matching a Candidate is refused, naming no Candidate'
);
select throws_ok(
  $$ select * from staff_console.make_referral('00000000-0000-4000-8000-0000000063e1', now(),
       '00000000-0000-4000-8000-0000000063aa', '00000000-0000-4000-8000-0000000063f3',
       pg_temp.details_id('00000000-0000-4000-8000-0000000063f3'), pg_temp.checked('00000000-0000-4000-8000-0000000063c5'),
       pg_temp.introduction()) $$,
  '23514', 'The Vendor hasn''t accepted the current Referral Terms',
  'a Vendor is referred only on its own acceptance'
);
select throws_ok(
  $$ select * from staff_console.make_referral('00000000-0000-4000-8000-0000000063e1', now(),
       '00000000-0000-4000-8000-0000000063aa', '00000000-0000-4000-8000-0000000063f1',
       pg_temp.details_id('00000000-0000-4000-8000-0000000063f1') - 1, pg_temp.checked('00000000-0000-4000-8000-0000000063c5'),
       pg_temp.introduction()) $$,
  '23514', null,
  'only on the details staff checked, the latest'
);
select throws_ok(
  $$ select * from staff_console.make_referral('00000000-0000-4000-8000-0000000063e1', now(),
       '00000000-0000-4000-8000-0000000063aa', '00000000-0000-4000-8000-0000000063f1',
       pg_temp.details_id('00000000-0000-4000-8000-0000000063f1'),
       pg_temp.checked('00000000-0000-4000-8000-0000000063c5', jsonb_build_object('licenceExpiresOn', pg_temp.today() - 1)),
       pg_temp.introduction()) $$,
  '23514', null,
  'never with a lapsed licence'
);
select throws_ok(
  $$ select * from staff_console.make_referral('00000000-0000-4000-8000-0000000063e1', now(),
       '00000000-0000-4000-8000-0000000063aa', '00000000-0000-4000-8000-0000000063f1',
       pg_temp.details_id('00000000-0000-4000-8000-0000000063f1'),
       pg_temp.checked('00000000-0000-4000-8000-0000000063c5', '{"marketplaceActive": false}'),
       pg_temp.introduction()) $$,
  '23514', null,
  'or unconfirmed on Marketplace'
);
select throws_ok(
  $$ select * from staff_console.make_referral('00000000-0000-4000-8000-0000000063e1', now(),
       '00000000-0000-4000-8000-0000000063aa', '00000000-0000-4000-8000-0000000063f1',
       pg_temp.details_id('00000000-0000-4000-8000-0000000063f1'), pg_temp.checked('00000000-0000-4000-8000-0000000063c5'),
       pg_temp.introduction('someone@pgtap-referrals.test')) $$,
  '23514', 'The introduction must copy a current Manager of the Association',
  'the introduction copies a current Manager, and no one else'
);
select throws_ok(
  $$ select * from staff_console.make_referral('00000000-0000-4000-8000-0000000063e1', now(),
       '00000000-0000-4000-8000-0000000063aa', gen_random_uuid(), 1,
       pg_temp.checked('00000000-0000-4000-8000-0000000063c5'), pg_temp.introduction()) $$,
  'P0002', null,
  'never an unknown Vendor'
);
select lives_ok(
  $$ select * from staff_console.make_referral('00000000-0000-4000-8000-0000000063e1', now(),
       '00000000-0000-4000-8000-0000000063aa', '00000000-0000-4000-8000-0000000063f1',
       pg_temp.details_id('00000000-0000-4000-8000-0000000063f1'), pg_temp.checked('00000000-0000-4000-8000-0000000063c5'),
       pg_temp.introduction()) $$,
  'staff refer Palmetto'
);
select throws_ok(
  $$ select * from staff_console.make_referral('00000000-0000-4000-8000-0000000063e1', now(),
       '00000000-0000-4000-8000-0000000063aa', '00000000-0000-4000-8000-0000000063f1',
       pg_temp.details_id('00000000-0000-4000-8000-0000000063f1'), pg_temp.checked('00000000-0000-4000-8000-0000000063c5'),
       pg_temp.introduction()) $$,
  '23505', 'This Vendor is already a Candidate on this Bid Request',
  'once'
);
select throws_ok(
  $$ select staff_console.answer_no_fit('00000000-0000-4000-8000-0000000063e1', now(),
       '00000000-0000-4000-8000-0000000063aa', 'Nobody fits.') $$,
  '23514', 'Vendors have already been referred to this Bid Request',
  'and No Marketplace Vendor fits is no longer the answer'
);
select is(
  (select array[marketplace_active::text, checklist_current::text, staff_name, terms_id::text, acceptance_id::text]
     from mercurius.referral_check where vendor_id = '00000000-0000-4000-8000-0000000063f1'),
  array['true', 'true', 'Sam Staff', '00000000-0000-4000-8000-0000000063d1', '00000000-0000-4000-8000-0000000063c5'],
  'the check is kept on the Mercurius side, with the staff member and the terms accepted'
);

reset role;

------------------------------------------------------------------------------
-- What the Referral made, on the Association's side.
------------------------------------------------------------------------------

select is(
  (select array_agg(business_name || ': ' || source::text order by created_at, business_name) from public.candidate
     where bid_request_id = '00000000-0000-4000-8000-0000000063a2'),
  array['Caloosa Turf & Tree Co.: manager', 'Palmetto Edge Landscaping: referral'],
  'Palmetto is a referred Candidate'
);
select is(
  (select array[marketplace_id, approved_on::text, staff_name] from public.referral r
     join public.candidate c on c.id = r.candidate_id
     where r.referral_request_id = '00000000-0000-4000-8000-0000000063aa'),
  array['MP-63-1', pg_temp.today()::text, 'Sam Staff'],
  'approved and active as of today, by Sam'
);
select is(
  (select recipients from public.email_message
     where association_id = '00000000-0000-4000-8000-0000000063a1' and kind = 'referral_introduction'),
  array['bids@palmetto.pgtap.test', 'dana@pgtap-referrals.test'],
  'the introduction goes to the Vendor, copying the Manager'
);
select is(
  (select array_agg(command order by id) from public.audit_log
     where association_id = '00000000-0000-4000-8000-0000000063a1' and actor_kind = 'staff'),
  array['referral.make'],
  'the Referral is Mercurius activity'
);
select is(
  (select detail ->> 'introducedTo' from public.audit_log
     where association_id = '00000000-0000-4000-8000-0000000063a1' and command = 'referral.make'),
  'bids@palmetto.pgtap.test',
  'naming who was introduced'
);
select ok(
  not (select detail ?| array['licenceExpiresOn', 'insuranceExpiresOn', 'warnings', 'acceptanceId'] from public.audit_log
         where association_id = '00000000-0000-4000-8000-0000000063a1' and command = 'referral.make'),
  'but never the check itself'
);
select is(
  (select count(*)::integer from mercurius.audit_log where command = 'referral.check'
     and detail ->> 'candidateId' = (select candidate_id::text from public.referral
                                      where referral_request_id = '00000000-0000-4000-8000-0000000063aa')),
  1,
  'the check is logged on the Mercurius side'
);

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000063a1', true);

select is(
  (select count(*)::integer from public.referral where referral_request_id = '00000000-0000-4000-8000-0000000063aa'),
  1,
  'the Manager reads the Referral'
);
select throws_ok($$ select 1 from mercurius.referral_check $$, '42501', null, 'but never the check behind it');
select throws_ok(
  $$ insert into public.referral (candidate_id, association_id, bid_request_id, referral_request_id, made_at, staff_id,
       staff_name, marketplace_id, services, approved_on)
     values ('00000000-0000-4000-8000-0000000063b1', '00000000-0000-4000-8000-0000000063a1',
       '00000000-0000-4000-8000-0000000063a2', '00000000-0000-4000-8000-0000000063aa', now(), gen_random_uuid(), 'Dana',
       'MP-X', 'Mowing', current_date) $$,
  '42501', null,
  'and can''t make one'
);
select throws_ok(
  $$ update public.referral set approved_on = current_date - 1 $$,
  '42501', null,
  'or change one'
);

reset role;

------------------------------------------------------------------------------
-- The Board selects Caloosa: staff see Palmetto not selected, and nothing of Caloosa.
------------------------------------------------------------------------------

insert into public.stored_file (id, association_id, stored_at, content_type, size_bytes, sha256, storage_key) values
  ('00000000-0000-4000-8000-0000000063b5', '00000000-0000-4000-8000-0000000063a1', now(), 'application/pdf', 10,
   repeat('a', 64), 'pgtap/referrals-caloosa');
insert into public.bid_version (
  id, association_id, bid_request_id, candidate_id, version, recorded_at, entered_by_kind, entered_by_id,
  entered_by_name, file_id, received_on, channel, amount_cents, price_basis, thirty_day_cancellation,
  general_liability, workers_comp
) values
  ('00000000-0000-4000-8000-0000000063b6', '00000000-0000-4000-8000-0000000063a1', '00000000-0000-4000-8000-0000000063a2',
   '00000000-0000-4000-8000-0000000063b1', 1, now(), 'manager', gen_random_uuid(), 'Dana Whitfield',
   '00000000-0000-4000-8000-0000000063b5', current_date, 'email', 5950000, 'per_year', 'yes', 'on_file', 'on_file');
update public.bid_request set state = 'bidding_closed' where id = '00000000-0000-4000-8000-0000000063a2';
insert into public.selection (
  id, association_id, bid_request_id, recorded_at, candidate_id, bid_version_id, meeting_on, first_year_value_cents,
  recorded_by_id, recorded_by_name
) values
  (gen_random_uuid(), '00000000-0000-4000-8000-0000000063a1', '00000000-0000-4000-8000-0000000063a2', now(),
   '00000000-0000-4000-8000-0000000063b1', '00000000-0000-4000-8000-0000000063b6', current_date, 5950000,
   gen_random_uuid(), 'Dana Whitfield');

set local role hoa_staff;

select is(
  (select (request -> 'referrals_made' -> 0 ->> 'outcome') from (select staff_console.open_referral_request('00000000-0000-4000-8000-0000000063e1', now(), '00000000-0000-4000-8000-0000000063aa') as request) opened),
  'not_selected',
  'staff see their Referral not selected'
);
select is(
  (select (request -> 'referrals_made' -> 0 ->> 'first_year_value_cents') from (select staff_console.open_referral_request('00000000-0000-4000-8000-0000000063e1', now(), '00000000-0000-4000-8000-0000000063aa') as request) opened),
  null,
  'with no Contract value'
);
select is(
  (select array_agg(key order by key) from (select staff_console.open_referral_request('00000000-0000-4000-8000-0000000063e1', now(), '00000000-0000-4000-8000-0000000063aa') as request) opened, jsonb_object_keys(request -> 'referrals_made' -> 0) as key),
  array['approved_on', 'association_id', 'bids', 'business_name', 'candidate_id', 'first_year_value_cents', 'made_at',
    'marketplace_id', 'outcome', 'referral_request_id', 'staff_name', 'status'],
  'each Referral shows only its own facts'
);
select ok(
  (select position('Caloosa' in request::text) = 0 and position('5950000' in request::text) = 0
     and position('00000000-0000-4000-8000-0000000063b1' in request::text) = 0 from (select staff_console.open_referral_request('00000000-0000-4000-8000-0000000063e1', now(), '00000000-0000-4000-8000-0000000063aa') as request) opened),
  'and nothing of the Vendor the Board selected'
);

reset role;

select * from finish();
rollback;
