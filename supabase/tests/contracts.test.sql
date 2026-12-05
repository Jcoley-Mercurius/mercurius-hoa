-- Database boundaries for Contracts (D-047, D-049, D-086, D-096, D-122): a
-- Contract's versions and publications are insert-only and scoped to its
-- Association; the first version is the one entered; a renewal names its
-- authorising director, and only a renewal records a warning; a Contract ends on
-- or after its start; a publication posts one of the Contract's own signed
-- files, once; and a re-bid's link to its Contract is never changed.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(15);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000004ae', now(), 'pgtap-contracts-a', false, 'Alpha HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000004be', now(), 'pgtap-contracts-b', false, 'Beta HOA', 'Lee', 'America/New_York');
insert into public.stored_file (id, association_id, storage_key, content_type, size_bytes, sha256, stored_at) values
  ('00000000-0000-4000-8000-00000004aef1', '00000000-0000-4000-8000-0000000004ae', 'a/signed', 'application/pdf', 10,
   repeat('a', 64), now()),
  ('00000000-0000-4000-8000-00000004aef2', '00000000-0000-4000-8000-0000000004ae', 'a/other', 'application/pdf', 10,
   repeat('c', 64), now()),
  ('00000000-0000-4000-8000-00000004aef3', '00000000-0000-4000-8000-0000000004ae', 'a/stray', 'application/pdf', 10,
   repeat('d', 64), now()),
  ('00000000-0000-4000-8000-00000004bef1', '00000000-0000-4000-8000-0000000004be', 'b/signed', 'application/pdf', 10,
   repeat('b', 64), now());
insert into public.contract (id, association_id, created_at) values
  ('00000000-0000-4000-8000-00000004ac01', '00000000-0000-4000-8000-0000000004ae', now()),
  ('00000000-0000-4000-8000-00000004bc01', '00000000-0000-4000-8000-0000000004be', now());
insert into public.contract_version (
  id, association_id, contract_id, version, change, party, subject, signed_on, starts_on, ends_on,
  thirty_day_cancellation, director_officer_interest, conflict_of_interest,
  signed_file_id, signed_has_text_layer, signed_is_tagged, recorded_at, recorded_by_id, recorded_by_name
) values
  (gen_random_uuid(), '00000000-0000-4000-8000-0000000004ae', '00000000-0000-4000-8000-00000004ac01', 1, 'entered',
   'Gulfline Grounds LLC', 'Landscape maintenance', '2025-12-31', '2026-01-16', '2027-01-15', true, false, false,
   '00000000-0000-4000-8000-00000004aef1', true, true, now(), gen_random_uuid(), 'Dana Whitfield'),
  (gen_random_uuid(), '00000000-0000-4000-8000-0000000004be', '00000000-0000-4000-8000-00000004bc01', 1, 'entered',
   'Beta Pools', 'Pool service', '2025-12-31', '2026-01-16', null, true, false, false,
   '00000000-0000-4000-8000-00000004bef1', true, true, now(), gen_random_uuid(), 'Dana Whitfield');

grant usage on schema extensions to hoa_app;

------------------------------------------------------------------------------
-- As hoa_app, scoped to Alpha.
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000004ae', true);

select is(
  (select count(*)::int from public.contract_version),
  1,
  'only the scoped Association''s Contracts are visible'
);
select throws_ok(
  $$ insert into public.contract (id, association_id, created_at)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000004be', now()) $$,
  '42501', null,
  'nor can one be entered for another Association'
);

-- ---- Versions (D-049) ----

select throws_ok(
  $$ insert into public.contract_version (
       id, association_id, contract_id, version, change, party, subject, signed_on, starts_on, ends_on,
       thirty_day_cancellation, director_officer_interest, conflict_of_interest,
       signed_file_id, signed_has_text_layer, signed_is_tagged, recorded_at, recorded_by_id, recorded_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000004ae', '00000000-0000-4000-8000-00000004ac01', 2, 'entered',
             'Gulfline Grounds LLC', 'Landscape maintenance', '2025-12-31', '2026-01-16', '2027-01-15', true, false, false,
             '00000000-0000-4000-8000-00000004aef1', true, true, now(), gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', null,
  'only the first version is the one entered'
);
select throws_ok(
  $$ insert into public.contract_version (
       id, association_id, contract_id, version, change, party, subject, signed_on, starts_on, ends_on,
       thirty_day_cancellation, director_officer_interest, conflict_of_interest,
       signed_file_id, signed_has_text_layer, signed_is_tagged, recorded_at, recorded_by_id, recorded_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000004ae', '00000000-0000-4000-8000-00000004ac01', 2, 'corrected',
             'Gulfline Grounds LLC', 'Landscape maintenance', '2025-12-31', '2026-01-16', '2026-01-15', true, false, false,
             '00000000-0000-4000-8000-00000004aef1', true, true, now(), gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', null,
  'a Contract ends on or after its start'
);
select throws_ok(
  $$ insert into public.contract_version (
       id, association_id, contract_id, version, change, party, subject, signed_on, starts_on, ends_on,
       thirty_day_cancellation, director_officer_interest, conflict_of_interest,
       signed_file_id, signed_has_text_layer, signed_is_tagged, recorded_at, recorded_by_id, recorded_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000004ae', '00000000-0000-4000-8000-00000004ac01', 2, 'renewed',
             'Gulfline Grounds LLC', 'Landscape maintenance', '2026-11-20', '2026-01-16', '2028-01-15', false, false, false,
             '00000000-0000-4000-8000-00000004aef2', true, true, now(), gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', null,
  'a renewal names its authorising director'
);
select throws_ok(
  $$ insert into public.contract_version (
       id, association_id, contract_id, version, change, party, subject, signed_on, starts_on, ends_on,
       thirty_day_cancellation, director_officer_interest, conflict_of_interest,
       signed_file_id, signed_has_text_layer, signed_is_tagged, warning, recorded_at, recorded_by_id, recorded_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000004ae', '00000000-0000-4000-8000-00000004ac01', 2, 'corrected',
             'Gulfline Grounds LLC', 'Landscape', '2025-12-31', '2026-01-16', '2027-01-15', false, false, false,
             '00000000-0000-4000-8000-00000004aef1', true, true, 'No 30-day cancellation.', now(), gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', null,
  'only a renewal records a warning'
);
select lives_ok(
  $$ insert into public.contract_version (
       id, association_id, contract_id, version, change, party, subject, signed_on, starts_on, ends_on,
       thirty_day_cancellation, director_officer_interest, conflict_of_interest,
       signed_file_id, signed_has_text_layer, signed_is_tagged, authorising_director, warning,
       recorded_at, recorded_by_id, recorded_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000004ae', '00000000-0000-4000-8000-00000004ac01', 2, 'renewed',
             'Gulfline Grounds LLC', 'Landscape maintenance', '2026-11-20', '2026-01-16', '2028-01-15', false, false, false,
             '00000000-0000-4000-8000-00000004aef2', true, true, 'Ruth Alvarez', 'No 30-day cancellation.',
             now(), gen_random_uuid(), 'Dana Whitfield') $$,
  'a renewal without a 30-day cancellation right is recorded with its warning, not refused'
);

-- ---- Publishing (D-047, D-088) ----

select throws_ok(
  $$ insert into public.contract_publication (
       id, association_id, contract_id, signed_file_id, posted_file_id, posted_has_text_layer, posted_is_tagged,
       published_at, publisher_id, publisher_name, authorising_director, redaction_confirmed)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000004ae', '00000000-0000-4000-8000-00000004ac01',
             '00000000-0000-4000-8000-00000004aef1', '00000000-0000-4000-8000-00000004aef1', true, true,
             now(), gen_random_uuid(), 'Dana Whitfield', 'Ruth Alvarez', '{}') $$,
  '23514', null,
  'a publication records the (5)(g) confirmation'
);
select lives_ok(
  $$ insert into public.contract_publication (
       id, association_id, contract_id, signed_file_id, posted_file_id, posted_has_text_layer, posted_is_tagged,
       published_at, publisher_id, publisher_name, authorising_director, redaction_confirmed)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000004ae', '00000000-0000-4000-8000-00000004ac01',
             '00000000-0000-4000-8000-00000004aef1', '00000000-0000-4000-8000-00000004aef1', true, true,
             now(), gen_random_uuid(), 'Dana Whitfield', 'Ruth Alvarez', '{"Social security numbers"}') $$,
  'a Contract''s signed file is Published'
);
select throws_ok(
  $$ insert into public.contract_publication (
       id, association_id, contract_id, signed_file_id, posted_file_id, posted_has_text_layer, posted_is_tagged,
       published_at, publisher_id, publisher_name, authorising_director, redaction_confirmed)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000004ae', '00000000-0000-4000-8000-00000004ac01',
             '00000000-0000-4000-8000-00000004aef1', '00000000-0000-4000-8000-00000004aef2', true, true,
             now(), gen_random_uuid(), 'Dana Whitfield', 'Ruth Alvarez', '{"Social security numbers"}') $$,
  '23505', null,
  'once'
);

select throws_ok(
  $$ insert into public.contract_publication (
       id, association_id, contract_id, signed_file_id, posted_file_id, posted_has_text_layer, posted_is_tagged,
       published_at, publisher_id, publisher_name, authorising_director, redaction_confirmed)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000004ae', '00000000-0000-4000-8000-00000004ac01',
             '00000000-0000-4000-8000-00000004aef3', '00000000-0000-4000-8000-00000004aef3', true, true,
             now(), gen_random_uuid(), 'Dana Whitfield', 'Ruth Alvarez', '{"Social security numbers"}') $$,
  '23514', 'A Contract''s publication posts one of its own signed files.',
  'a publication posts one of the Contract''s own signed files'
);

-- ---- Re-bid (D-049) ----

select lives_ok(
  $$ insert into public.bid_request (id, association_id, created_at, title, scope, bid_due_on, competitive_bids_required, rebid_of_contract_id)
     values ('00000000-0000-4000-8000-00000004ab01', '00000000-0000-4000-8000-0000000004ae', now(), 'Landscape, 2027',
             'Landscape maintenance', '2026-12-20', 'yes', '00000000-0000-4000-8000-00000004ac01') $$,
  'a Bid Request is opened as a re-bid of a Contract'
);
select throws_ok(
  $$ update public.bid_request set rebid_of_contract_id = null where id = '00000000-0000-4000-8000-00000004ab01' $$,
  '42501', null,
  'and its link is never changed'
);

-- ---- Insert-only (D-122) ----

select throws_ok(
  $$ update public.contract_version set party = 'Changed' $$,
  '42501', null,
  'a Contract version can''t be changed'
);
select throws_ok(
  $$ delete from public.contract_publication $$,
  '42501', null,
  'nor a publication deleted'
);

select * from finish();
rollback;
