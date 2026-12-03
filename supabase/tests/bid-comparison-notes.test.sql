-- Database boundaries for the Manager's notes on the Bid Comparison (D-053,
-- D-122): they stay with their Association and their Bid Request, a Bid's note
-- is on a Candidate of the same Bid Request, and they are insert-only. The note
-- no longer lives on a Bid version.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(10);

select hasnt_column('public', 'bid_version', 'manager_note', 'a Bid version holds no note: notes are their own records');

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000000a9', now(), 'pgtap-note-a', false, 'Alpha HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000000b9', now(), 'pgtap-note-b', false, 'Beta HOA', 'Lee', 'America/New_York');
insert into public.bid_request (id, association_id, created_at, title, scope, bid_due_on, competitive_bids_required)
values
  ('00000000-0000-4000-8000-00000000a9a1', '00000000-0000-4000-8000-0000000000a9', now(),
   'Alpha landscape', 'Mowing and mulch.', '2026-12-15', 'yes'),
  ('00000000-0000-4000-8000-00000000a9a2', '00000000-0000-4000-8000-0000000000a9', now(),
   'Alpha pool', 'Resurfacing.', '2026-12-15', 'no'),
  ('00000000-0000-4000-8000-00000000b9a1', '00000000-0000-4000-8000-0000000000b9', now(),
   'Beta landscape', 'Mowing and mulch.', '2026-12-15', 'unsure');
insert into public.candidate (id, association_id, bid_request_id, created_at, source, business_name) values
  ('00000000-0000-4000-8000-00000000a9d1', '00000000-0000-4000-8000-0000000000a9',
   '00000000-0000-4000-8000-00000000a9a1', now(), 'incumbent', 'Gulfline Grounds LLC');
insert into public.bid_comparison_note (
  id, association_id, bid_request_id, candidate_id, written_at, written_by_id, written_by_name, body
) values
  ('00000000-0000-4000-8000-00000000b9e1', '00000000-0000-4000-8000-0000000000b9',
   '00000000-0000-4000-8000-00000000b9a1', null, now(), gen_random_uuid(), 'Beta Manager', 'Beta overall note.');

grant usage on schema extensions to hoa_app;

------------------------------------------------------------------------------
-- As hoa_app, scoped to Alpha.
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000000a9', true);

select lives_ok(
  $$ insert into public.bid_comparison_note (
       id, association_id, bid_request_id, candidate_id, written_at, written_by_id, written_by_name, body)
     values ('00000000-0000-4000-8000-00000000a9e1', '00000000-0000-4000-8000-0000000000a9',
             '00000000-0000-4000-8000-00000000a9a1', '00000000-0000-4000-8000-00000000a9d1', now(),
             gen_random_uuid(), 'Dana Whitfield', 'Incumbent since 2023.') $$,
  'a Manager''s note on a Bid is recorded with who wrote it'
);
select lives_ok(
  $$ insert into public.bid_comparison_note (
       id, association_id, bid_request_id, candidate_id, written_at, written_by_id, written_by_name, body)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a9', '00000000-0000-4000-8000-00000000a9a1',
             null, now(), gen_random_uuid(), 'Dana Whitfield', null) $$,
  'an overall note, here a clearing with no text, is recorded'
);
select results_eq(
  $$ select written_by_name from public.bid_comparison_note order by sequence $$,
  $$ values ('Dana Whitfield'), ('Dana Whitfield') $$,
  'only the scoped Association''s notes are visible'
);
select throws_ok(
  $$ insert into public.bid_comparison_note (
       id, association_id, bid_request_id, candidate_id, written_at, written_by_id, written_by_name, body)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a9', '00000000-0000-4000-8000-00000000a9a2',
             '00000000-0000-4000-8000-00000000a9d1', now(), gen_random_uuid(), 'Dana Whitfield', 'Wrong request.') $$,
  '23503', null,
  'a Bid''s note must be on a Candidate of the same Bid Request'
);
select throws_ok(
  $$ insert into public.bid_comparison_note (
       id, association_id, bid_request_id, candidate_id, written_at, written_by_id, written_by_name, body)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000b9', '00000000-0000-4000-8000-00000000b9a1',
             null, now(), gen_random_uuid(), 'Dana Whitfield', 'Into Beta.') $$,
  '42501', null,
  'a note cannot be written into another Association'
);
select throws_ok(
  $$ insert into public.bid_comparison_note (
       id, association_id, bid_request_id, candidate_id, written_at, written_by_id, written_by_name, body)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a9', '00000000-0000-4000-8000-00000000a9a1',
             null, now(), gen_random_uuid(), 'Dana Whitfield', '   ') $$,
  '23514', null,
  'a blank note is refused: clearing is no text at all'
);
select throws_ok(
  $$ update public.bid_comparison_note set body = 'Reworded.' $$,
  '42501', null,
  'a note cannot be changed in place'
);
select throws_ok(
  $$ delete from public.bid_comparison_note $$,
  '42501', null,
  'a note cannot be deleted'
);
select throws_ok(
  $$ truncate public.bid_comparison_note $$,
  '42501', null,
  'the notes cannot be truncated'
);

reset role;

select * from finish();
rollback;
