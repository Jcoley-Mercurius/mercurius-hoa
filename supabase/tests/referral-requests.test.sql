-- ADR-0001 for Referral Requests (D-102, D-103, D-109, D-114, D-121): staff see a
-- Bid Request only once it has a Referral Request, and then only the D-103 fields,
-- read through a function that logs each view. The Manager's records are
-- insert-only and stay with their Association.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(24);

-- Alpha has two Open Bid Requests, one with a Referral Request sharing one of
-- its two scope documents. Beta's Bid Request has none.
insert into public.association (id, created_at, subdomain, demo, legal_name, display_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000061a1', now(), 'pgtap-referral-a', false, 'Alpha Homeowners'' Association, Inc.', 'Alpha', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000061b1', now(), 'pgtap-referral-b', false, 'Beta Homeowners'' Association, Inc.', null, 'Collier', 'America/New_York');
insert into public.bid_request (id, association_id, created_at, title, scope, bid_due_on, desired_start_on,
  incumbent_contract_ends_on, competitive_bids_required) values
  ('00000000-0000-4000-8000-0000000061a2', '00000000-0000-4000-8000-0000000061a1', now(), 'Alpha landscape',
   'Mowing and mulch.', '2026-11-20', '2027-01-16', '2027-01-15', 'yes'),
  ('00000000-0000-4000-8000-0000000061a3', '00000000-0000-4000-8000-0000000061a1', now(), 'Alpha roof',
   'Reroof the clubhouse.', '2026-11-20', null, null, 'unsure'),
  ('00000000-0000-4000-8000-0000000061b2', '00000000-0000-4000-8000-0000000061b1', now(), 'Beta pool',
   'Resurface the pool.', '2026-11-20', null, null, 'no');
insert into public.scope_line (id, association_id, bid_request_id, created_at, position, description) values
  ('00000000-0000-4000-8000-0000000061c1', '00000000-0000-4000-8000-0000000061a1', '00000000-0000-4000-8000-0000000061a2', now(), 1, 'Mowing'),
  ('00000000-0000-4000-8000-0000000061c2', '00000000-0000-4000-8000-0000000061a1', '00000000-0000-4000-8000-0000000061a2', now(), 2, 'Mulch'),
  ('00000000-0000-4000-8000-0000000061c3', '00000000-0000-4000-8000-0000000061a1', '00000000-0000-4000-8000-0000000061a2', now(), null, 'Taken off');
insert into public.stored_file (id, association_id, storage_key, content_type, size_bytes, sha256, stored_at) values
  ('00000000-0000-4000-8000-0000000061f1', '00000000-0000-4000-8000-0000000061a1', 'pgtap/referral-shared', 'application/pdf', 10, repeat('a', 64), now()),
  ('00000000-0000-4000-8000-0000000061f2', '00000000-0000-4000-8000-0000000061a1', 'pgtap/referral-unshared', 'application/pdf', 10, repeat('b', 64), now()),
  ('00000000-0000-4000-8000-0000000061f3', '00000000-0000-4000-8000-0000000061a1', 'pgtap/referral-roof', 'application/pdf', 10, repeat('c', 64), now());
insert into public.bid_request_document (id, association_id, bid_request_id, file_id, title, attached_at) values
  ('00000000-0000-4000-8000-0000000061d1', '00000000-0000-4000-8000-0000000061a1', '00000000-0000-4000-8000-0000000061a2',
   '00000000-0000-4000-8000-0000000061f1', 'Scope of work', now()),
  ('00000000-0000-4000-8000-0000000061d2', '00000000-0000-4000-8000-0000000061a1', '00000000-0000-4000-8000-0000000061a2',
   '00000000-0000-4000-8000-0000000061f2', 'Site plan', now()),
  ('00000000-0000-4000-8000-0000000061d3', '00000000-0000-4000-8000-0000000061a1', '00000000-0000-4000-8000-0000000061a3',
   '00000000-0000-4000-8000-0000000061f3', 'Roof survey', now());
insert into staff."user" (id, name, email) values
  ('00000000-0000-4000-8000-0000000061e1', 'Sam Staff', 'sam@pgtap-referral.test');

grant usage on schema extensions to hoa_app, hoa_staff;

------------------------------------------------------------------------------
-- The Manager's records: in scope, Open only through the app, insert-only.
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000061a1', true);

select lives_ok(
  $$ insert into public.referral_request (id, association_id, bid_request_id, requested_at, requested_by_id, requested_by_name, community_zip)
     values ('00000000-0000-4000-8000-0000000061aa', '00000000-0000-4000-8000-0000000061a1', '00000000-0000-4000-8000-0000000061a2',
       now(), gen_random_uuid(), 'Dana Whitfield', '33913') $$,
  'the Manager makes a Referral Request'
);
select lives_ok(
  $$ insert into public.referral_request_document (association_id, bid_request_id, referral_request_id, bid_request_document_id)
     values ('00000000-0000-4000-8000-0000000061a1', '00000000-0000-4000-8000-0000000061a2',
       '00000000-0000-4000-8000-0000000061aa', '00000000-0000-4000-8000-0000000061d1') $$,
  'and shares one scope document'
);
select throws_ok(
  $$ insert into public.referral_request_document (association_id, bid_request_id, referral_request_id, bid_request_document_id)
     values ('00000000-0000-4000-8000-0000000061a1', '00000000-0000-4000-8000-0000000061a2',
       '00000000-0000-4000-8000-0000000061aa', '00000000-0000-4000-8000-0000000061d3') $$,
  '23503', null,
  'never a document from another Bid Request'
);
select throws_ok(
  $$ insert into public.referral_request (id, association_id, bid_request_id, requested_at, requested_by_id, requested_by_name, community_zip)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000061a1', '00000000-0000-4000-8000-0000000061a2',
       now(), gen_random_uuid(), 'Dana Whitfield', '33913') $$,
  '23505', null,
  'once per Bid Request'
);
select throws_ok(
  $$ insert into public.referral_request (id, association_id, bid_request_id, requested_at, requested_by_id, requested_by_name, community_zip)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000061a1', '00000000-0000-4000-8000-0000000061a3',
       now(), gen_random_uuid(), 'Dana Whitfield', '3391') $$,
  '23514', null,
  'with a five-digit ZIP'
);
select throws_ok(
  $$ insert into public.referral_request (id, association_id, bid_request_id, requested_at, requested_by_id, requested_by_name, community_zip)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000061b1', '00000000-0000-4000-8000-0000000061b2',
       now(), gen_random_uuid(), 'Dana Whitfield', '34102') $$,
  '42501', null,
  'never for another Association'
);
select throws_ok(
  $$ update public.referral_request set community_zip = '33999' $$,
  '42501', null,
  'a Referral Request is never changed'
);
select throws_ok(
  $$ delete from public.referral_request $$,
  '42501', null,
  'or deleted'
);
select throws_ok(
  $$ insert into public.referral_no_fit (referral_request_id, association_id, answered_at, staff_id, staff_name)
     values ('00000000-0000-4000-8000-0000000061aa', '00000000-0000-4000-8000-0000000061a1', now(), gen_random_uuid(), 'Dana') $$,
  '42501', null,
  'the Manager can''t answer it for staff'
);

reset role;

------------------------------------------------------------------------------
-- The staff view holds only the D-103 fields.
------------------------------------------------------------------------------

select is(
  (select array_agg(column_name::text order by column_name::text)
     from information_schema.columns
     where table_schema = 'staff_console' and table_name = 'referral_request'),
  array['association_id', 'association_name', 'bid_due_on', 'bid_request_id', 'closed_out', 'community_zip',
    'county', 'demo', 'desired_start_on', 'id', 'no_fit_at', 'no_fit_reason', 'referrals', 'requested_at',
    'requested_by_id', 'scope', 'state', 'time_zone', 'title', 'withdrawal_reason', 'withdrawn_at'],
  'the staff view holds only the D-103 fields and the request''s own facts, with who asked, how many were referred '
  'and the Association''s time zone, for the dates on a Bid'
);
select is(
  (select array_agg(column_name::text order by column_name::text)
     from information_schema.columns
     where table_schema = 'staff_console' and table_name = 'referral_request_document'),
  array['content_type', 'document_id', 'referral_request_id', 'size_bytes', 'title'],
  'a shared document shows its title and type, never where it is kept'
);
select is(
  (select array_agg(id) from staff_console.referral_request
     where association_id in ('00000000-0000-4000-8000-0000000061a1', '00000000-0000-4000-8000-0000000061b1')),
  array['00000000-0000-4000-8000-0000000061aa'::uuid],
  'only a Bid Request with a Referral Request is in the staff view'
);
select is(
  (select array_agg(title order by title) from staff_console.referral_request_document
     where referral_request_id = '00000000-0000-4000-8000-0000000061aa'),
  array['Scope of work'],
  'only the documents ticked as shareable'
);
select is(
  (select array_agg(description order by position) from staff_console.referral_request_scope_line
     where referral_request_id = '00000000-0000-4000-8000-0000000061aa'),
  array['Mowing', 'Mulch'],
  'the Scope Lines in order, leaving out one taken off'
);

------------------------------------------------------------------------------
-- Staff read it only through the logged function.
------------------------------------------------------------------------------

set local role hoa_staff;

select throws_ok($$ select 1 from public.referral_request $$, '42501', null,
  'staff cannot read the Referral Request table');
select throws_ok($$ select 1 from staff_console.referral_request $$, '42501', null,
  'staff cannot read the staff view without logging it');
select throws_ok($$ select 1 from staff_console.referral_request_scope_line $$, '42501', null,
  'nor its Scope Lines');
select is(
  (select array_agg(title) from staff_console.referral_queue
     where association_id in ('00000000-0000-4000-8000-0000000061a1', '00000000-0000-4000-8000-0000000061b1')),
  array['Alpha landscape'],
  'the queue names only Bid Requests with a Referral Request'
);
select is(
  (staff_console.open_referral_request('00000000-0000-4000-8000-0000000061e1', now(), '00000000-0000-4000-8000-0000000061aa')
    ->> 'community_zip'),
  '33913',
  'staff open the Referral Request'
);
select throws_ok(
  $$ select * from staff_console.open_shared_document('00000000-0000-4000-8000-0000000061e1', now(),
       '00000000-0000-4000-8000-0000000061aa', '00000000-0000-4000-8000-0000000061d2') $$,
  'P0002', null,
  'staff cannot open a scope document left unshared'
);
select lives_ok(
  $$ select staff_console.answer_no_fit('00000000-0000-4000-8000-0000000061e1', now(),
       '00000000-0000-4000-8000-0000000061aa', 'No Marketplace roofer near 33913.') $$,
  'staff answer No Marketplace Vendor fits'
);
select throws_ok(
  $$ select staff_console.answer_no_fit('00000000-0000-4000-8000-0000000061e1', now(),
       '00000000-0000-4000-8000-0000000061aa', null) $$,
  '23505', null,
  'once'
);

reset role;

select is(
  (select array_agg(command order by id) from public.audit_log
     where association_id = '00000000-0000-4000-8000-0000000061a1' and actor_kind = 'staff'),
  array['referral_request.view', 'referral_request.no_fit'],
  'each view and the answer are Mercurius activity'
);

-- Once Cancelled, staff see only what identifies the request (D-103).
update public.bid_request set state = 'cancelled' where id = '00000000-0000-4000-8000-0000000061a2';
select is(
  (select row(title, scope, county, community_zip, bid_due_on)::text from staff_console.referral_request
     where id = '00000000-0000-4000-8000-0000000061aa'),
  row('Alpha landscape', null::text, null::text, null::text, null::date)::text,
  'once Cancelled, only the title stays'
);

select * from finish();
rollback;
