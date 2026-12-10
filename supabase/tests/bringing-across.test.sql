-- Database boundaries for bringing an Association across (D-092, D-122, D-144,
-- D-145): a record of an earlier posting on the previous website is
-- insert-only, kept with its Association, and posted before it was recorded; a
-- section e document is a list of bids from the previous website, with the date
-- bidding closed, and nothing else has that date.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(10);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000000a7', now(), 'pgtap-across-a', false, 'Alpha HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000000b7', now(), 'pgtap-across-b', false, 'Beta HOA', 'Lee', 'America/New_York');
insert into public.notice (id, association_id, created_at, meeting_type, meeting_kind, meeting_date, start_time, place)
values
  ('00000000-0000-4000-8000-00000000a7a1', '00000000-0000-4000-8000-0000000000a7', now(), 'board_meeting', 'regular',
   '2026-12-14', '18:30', 'Alpha Clubhouse');
insert into public.stored_file (id, association_id, storage_key, content_type, size_bytes, sha256, stored_at) values
  ('00000000-0000-4000-8000-00000000a7f1', '00000000-0000-4000-8000-0000000000a7', 'pgtap/a7f1', 'image/png', 10,
   repeat('0', 64), now()),
  ('00000000-0000-4000-8000-00000000b7f1', '00000000-0000-4000-8000-0000000000b7', 'pgtap/b7f1', 'image/png', 10,
   repeat('0', 64), now());

grant usage on schema extensions to hoa_app;

------------------------------------------------------------------------------
-- As hoa_app, scoped to Alpha.
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000000a7', true);

create function pg_temp.record_posting(version integer, first_posted timestamptz, evidence uuid)
  returns void language sql as $$
  insert into public.notice_previous_posting (
    id, association_id, notice_id, version, first_posted_at, evidence_file_id, recorded_at, recorder_id, recorder_name)
  values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a7', '00000000-0000-4000-8000-00000000a7a1', version,
          first_posted, evidence, '2026-11-16 19:00+00', gen_random_uuid(), 'A Manager')
$$;

select lives_ok(
  $$ select pg_temp.record_posting(1, '2026-11-10 14:15+00', '00000000-0000-4000-8000-00000000a7f1') $$,
  'a Manager records an earlier posting with evidence'
);
select throws_ok(
  $$ select pg_temp.record_posting(2, '2026-11-17 14:15+00', null) $$,
  '23514', null,
  'it was posted on the previous website before it was recorded'
);
select throws_ok(
  $$ select pg_temp.record_posting(2, '2026-11-10 14:15+00', '00000000-0000-4000-8000-00000000b7f1') $$,
  '23503', null,
  'its evidence is a file of its own Association'
);
select throws_ok(
  $$ update public.notice_previous_posting set first_posted_at = '2026-11-01 00:00+00' $$,
  '42501', null,
  'a record is never changed: a correction is the next version'
);
select throws_ok(
  $$ delete from public.notice_previous_posting $$,
  '42501', null,
  'a record is never deleted'
);

create function pg_temp.document(section text, closed date)
  returns void language sql as $$
  insert into public.association_document (id, association_id, section, created_at, bidding_closed_on)
  values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a7', section::public.association_document_section, now(),
          closed)
$$;

select lives_ok(
  $$ select pg_temp.document('contracts_and_bids', '2026-03-31') $$,
  'a list of bids from the previous website goes into section e with the date bidding closed'
);
select throws_ok(
  $$ select pg_temp.document('contracts_and_bids', null) $$,
  '23514', null,
  'nothing goes into section e without the date bidding closed'
);
select throws_ok(
  $$ select pg_temp.document('other_documents', '2026-03-31') $$,
  '23514', null,
  'only a section e document has the date bidding closed'
);

------------------------------------------------------------------------------
-- Scoped to Beta: Alpha's records are out of sight.
------------------------------------------------------------------------------

select set_config('app.association_id', '00000000-0000-4000-8000-0000000000b7', true);

select is(
  (select count(*) from public.notice_previous_posting)::integer, 0,
  'another Association never sees the record'
);
select is(
  (select count(*) from public.association_document where section = 'contracts_and_bids')::integer, 0,
  'another Association never sees the list'
);

select * from finish();
rollback;
