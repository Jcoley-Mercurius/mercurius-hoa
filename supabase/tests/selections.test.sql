-- Database boundaries for the Selection and the signed Contract (D-045, D-047,
-- D-122): a Selection names a Candidate with a Bid of its own on the same Bid
-- Request, needs a first-year value above zero, and only one stands at a time;
-- undoing one needs a reason and happens once; a Contract comes from a standing
-- Selection, once, and then that Selection can't be undone. All of it stays with
-- its Association and is insert-only.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(20);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000005ae', now(), 'pgtap-select-a', false, 'Alpha HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000005be', now(), 'pgtap-select-b', false, 'Beta HOA', 'Lee', 'America/New_York');
insert into public.bid_request (id, association_id, created_at, title, scope, bid_due_on, competitive_bids_required, state)
values
  ('00000000-0000-4000-8000-00000005ab01', '00000000-0000-4000-8000-0000000005ae', now(),
   'Alpha landscape', 'Mowing and mulch.', '2026-11-15', 'yes', 'bidding_closed'),
  ('00000000-0000-4000-8000-00000005bb01', '00000000-0000-4000-8000-0000000005be', now(),
   'Beta landscape', 'Mowing and mulch.', '2026-11-15', 'yes', 'bidding_closed');
insert into public.candidate (id, association_id, bid_request_id, created_at, source, business_name, outcome) values
  -- Gulfline has a Bid; Sunrise declined and has none.
  ('00000000-0000-4000-8000-00000005ac01', '00000000-0000-4000-8000-0000000005ae',
   '00000000-0000-4000-8000-00000005ab01', now(), 'incumbent', 'Gulfline Grounds LLC', 'bid_received'),
  ('00000000-0000-4000-8000-00000005ac02', '00000000-0000-4000-8000-0000000005ae',
   '00000000-0000-4000-8000-00000005ab01', now(), 'manager', 'Sunrise Lawn Pros', 'declined');
insert into public.stored_file (id, association_id, stored_at, content_type, size_bytes, sha256, storage_key)
values
  ('00000000-0000-4000-8000-00000005af01', '00000000-0000-4000-8000-0000000005ae', now(), 'application/pdf', 10,
   repeat('a', 64), 'pgtap/select-a1');
insert into public.bid_version (
  id, association_id, bid_request_id, candidate_id, version, recorded_at, entered_by_kind, entered_by_id,
  entered_by_name, file_id, received_on, channel, amount_cents, price_basis, thirty_day_cancellation,
  general_liability, workers_comp
) values
  ('00000000-0000-4000-8000-00000005ad01', '00000000-0000-4000-8000-0000000005ae',
   '00000000-0000-4000-8000-00000005ab01', '00000000-0000-4000-8000-00000005ac01', 1, now(), 'manager',
   gen_random_uuid(), 'Dana Whitfield', '00000000-0000-4000-8000-00000005af01', '2026-11-12', 'email', 5880000,
   'per_year', 'yes', 'on_file', 'on_file');

grant usage on schema extensions to hoa_app;

------------------------------------------------------------------------------
-- As hoa_app, scoped to Alpha.
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000005ae', true);

-- ---- The new states ----

select lives_ok(
  $$ update public.bid_request set state = 'selected' where id = '00000000-0000-4000-8000-00000005ab01' $$,
  'a Bid Request can be Selected'
);

-- ---- A Selection is a Candidate with a Bid ----

select throws_ok(
  $$ insert into public.selection (
       id, association_id, bid_request_id, recorded_at, candidate_id, bid_version_id, meeting_on,
       first_year_value_cents, recorded_by_id, recorded_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000005ae', '00000000-0000-4000-8000-00000005ab01', now(),
             '00000000-0000-4000-8000-00000005ac02', '00000000-0000-4000-8000-00000005ad01', '2026-12-03',
             5880000, gen_random_uuid(), 'Dana Whitfield') $$,
  '23503', null,
  'a Selection can''t name another Candidate''s Bid'
);
select throws_ok(
  $$ insert into public.selection (
       id, association_id, bid_request_id, recorded_at, candidate_id, bid_version_id, meeting_on,
       first_year_value_cents, recorded_by_id, recorded_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000005ae', '00000000-0000-4000-8000-00000005ab01', now(),
             '00000000-0000-4000-8000-00000005ac01', '00000000-0000-4000-8000-00000005ad01', '2026-12-03',
             0, gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', null,
  'a Selection''s first-year value is above zero'
);
select throws_ok(
  $$ insert into public.selection (
       id, association_id, bid_request_id, recorded_at, candidate_id, bid_version_id, meeting_on,
       first_year_value_cents, warnings, recorded_by_id, recorded_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000005ae', '00000000-0000-4000-8000-00000005ab01', now(),
             '00000000-0000-4000-8000-00000005ac01', '00000000-0000-4000-8000-00000005ad01', '2026-12-03',
             5880000, '{""}', gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', null,
  'a Selection''s warnings are never blank'
);
select lives_ok(
  $$ insert into public.selection (
       id, association_id, bid_request_id, recorded_at, candidate_id, bid_version_id, meeting_on,
       first_year_value_cents, warnings, recorded_by_id, recorded_by_name)
     values ('00000000-0000-4000-8000-00000005a501', '00000000-0000-4000-8000-0000000005ae',
             '00000000-0000-4000-8000-00000005ab01', now(), '00000000-0000-4000-8000-00000005ac01',
             '00000000-0000-4000-8000-00000005ad01', '2026-12-14', 5880000, '{"This meeting is in the future"}',
             gen_random_uuid(), 'Dana Whitfield') $$,
  'a Selection is recorded with its Bid, meeting date, value and warnings'
);
select throws_ok(
  $$ insert into public.selection (
       id, association_id, bid_request_id, recorded_at, candidate_id, bid_version_id, meeting_on,
       first_year_value_cents, recorded_by_id, recorded_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000005ae', '00000000-0000-4000-8000-00000005ab01', now(),
             '00000000-0000-4000-8000-00000005ac01', '00000000-0000-4000-8000-00000005ad01', '2026-12-03',
             5880000, gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', null,
  'only one Selection stands at a time'
);
select throws_ok(
  $$ insert into public.selection (
       id, association_id, bid_request_id, recorded_at, candidate_id, bid_version_id, meeting_on,
       first_year_value_cents, recorded_by_id, recorded_by_name)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000005be', '00000000-0000-4000-8000-00000005bb01', now(),
             '00000000-0000-4000-8000-00000005ac01', '00000000-0000-4000-8000-00000005ad01', '2026-12-03',
             5880000, gen_random_uuid(), 'Dana Whitfield') $$,
  '42501', null,
  'a Selection cannot be recorded in another Association'
);

-- ---- Undoing it ----

select throws_ok(
  $$ insert into public.selection_undo (
       selection_id, association_id, bid_request_id, undone_at, reason, undone_by_id, undone_by_name)
     values ('00000000-0000-4000-8000-00000005a501', '00000000-0000-4000-8000-0000000005ae',
             '00000000-0000-4000-8000-00000005ab01', now(), '  ', gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', null,
  'undoing a Selection needs a reason'
);
select lives_ok(
  $$ insert into public.selection_undo (
       selection_id, association_id, bid_request_id, undone_at, reason, undone_by_id, undone_by_name)
     values ('00000000-0000-4000-8000-00000005a501', '00000000-0000-4000-8000-0000000005ae',
             '00000000-0000-4000-8000-00000005ab01', now(), 'Never signed.', gen_random_uuid(), 'Dana Whitfield') $$,
  'a Selection is undone with a reason'
);
select throws_ok(
  $$ insert into public.selection_undo (
       selection_id, association_id, bid_request_id, undone_at, reason, undone_by_id, undone_by_name)
     values ('00000000-0000-4000-8000-00000005a501', '00000000-0000-4000-8000-0000000005ae',
             '00000000-0000-4000-8000-00000005ab01', now(), 'Again.', gen_random_uuid(), 'Dana Whitfield') $$,
  '23505', null,
  'a Selection is undone once'
);
select throws_ok(
  $$ insert into public.contract (id, association_id, created_at, selection_id)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000005ae', now(), '00000000-0000-4000-8000-00000005a501') $$,
  '23514', null,
  'an undone Selection gets no Contract'
);

-- ---- Another Selection, and its Contract ----

select lives_ok(
  $$ insert into public.selection (
       id, association_id, bid_request_id, recorded_at, candidate_id, bid_version_id, meeting_on,
       first_year_value_cents, recorded_by_id, recorded_by_name)
     values ('00000000-0000-4000-8000-00000005a502', '00000000-0000-4000-8000-0000000005ae',
             '00000000-0000-4000-8000-00000005ab01', now(), '00000000-0000-4000-8000-00000005ac01',
             '00000000-0000-4000-8000-00000005ad01', '2026-12-07', 5700000, gen_random_uuid(), 'Dana Whitfield') $$,
  'once undone, another Selection can be recorded'
);
select lives_ok(
  $$ insert into public.contract (id, association_id, created_at, selection_id)
     values ('00000000-0000-4000-8000-00000005ac91', '00000000-0000-4000-8000-0000000005ae', now(),
             '00000000-0000-4000-8000-00000005a502');
     update public.bid_request set state = 'contracted' where id = '00000000-0000-4000-8000-00000005ab01' $$,
  'the signed Contract is created from the standing Selection, and the Bid Request is Contracted'
);
select throws_ok(
  $$ insert into public.contract (id, association_id, created_at, selection_id)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000005ae', now(), '00000000-0000-4000-8000-00000005a502') $$,
  '23505', null,
  'a Selection has one Contract'
);
select throws_ok(
  $$ insert into public.selection_undo (
       selection_id, association_id, bid_request_id, undone_at, reason, undone_by_id, undone_by_name)
     values ('00000000-0000-4000-8000-00000005a502', '00000000-0000-4000-8000-0000000005ae',
             '00000000-0000-4000-8000-00000005ab01', now(), 'Changed our minds.', gen_random_uuid(), 'Dana Whitfield') $$,
  '23514', null,
  'a Selection whose Contract is signed can''t be undone'
);

-- ---- Insert-only ----

select throws_ok(
  $$ update public.selection set first_year_value_cents = 1 $$,
  '42501', null,
  'a Selection cannot be changed'
);
select throws_ok(
  $$ delete from public.selection $$,
  '42501', null,
  'a Selection cannot be deleted'
);
select throws_ok(
  $$ update public.selection_undo set reason = 'Reworded.' $$,
  '42501', null,
  'an undoing cannot be changed'
);
select throws_ok(
  $$ update public.contract set selection_id = null $$,
  '42501', null,
  'a Contract''s Selection cannot be changed'
);
select throws_ok(
  $$ truncate public.selection, public.selection_undo $$,
  '42501', null,
  'neither can be truncated'
);

reset role;

select * from finish();
rollback;
