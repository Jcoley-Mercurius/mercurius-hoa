-- Database boundaries for Bids and the records bucket (D-043, D-052, D-122,
-- D-123): the records bucket refuses deletes whoever asks, Bid versions and their
-- Scope Line marks stay with their Association and their Bid Request, keep their
-- D-052 rules, and are insert-only.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(24);

------------------------------------------------------------------------------
-- The records bucket keeps every file (D-123). As the database owner, with
-- Storage's own guard switched off the way its API switches it off, so only this
-- app's trigger stands in the way.
------------------------------------------------------------------------------

insert into storage.objects (bucket_id, name) values
  ('records', 'pgtap/kept'),
  ('quarantine', 'pgtap/arriving'),
  ('quarantine', 'pgtap/abandoned');
select set_config('storage.allow_delete_query', 'true', true);

select throws_ok(
  $$ delete from storage.objects where bucket_id = 'records' and name = 'pgtap/kept' $$,
  '42501', 'Files in the records bucket are never deleted (D-123).',
  'a file in the records bucket cannot be deleted'
);
select throws_ok(
  $$ update storage.objects set bucket_id = 'quarantine' where bucket_id = 'records' and name = 'pgtap/kept' $$,
  '42501', 'Files in the records bucket are never moved or replaced (D-123).',
  'a file cannot be moved out of the records bucket'
);
select throws_ok(
  $$ update storage.objects set name = 'pgtap/renamed' where bucket_id = 'records' and name = 'pgtap/kept' $$,
  '42501', 'Files in the records bucket are never moved or replaced (D-123).',
  'a file in the records bucket cannot be renamed'
);
select throws_ok(
  $$ update storage.objects set version = 'overwritten' where bucket_id = 'records' and name = 'pgtap/kept' $$,
  '42501', 'Files in the records bucket are never moved or replaced (D-123).',
  'a file in the records bucket cannot be overwritten'
);
select lives_ok(
  $$ update storage.objects set last_accessed_at = now(), metadata = '{"size": 1}'
     where bucket_id = 'records' and name = 'pgtap/kept' $$,
  'Storage may still update a kept file''s own bookkeeping'
);
select lives_ok(
  $$ update storage.objects set bucket_id = 'records', name = 'pgtap/moved-in'
     where bucket_id = 'quarantine' and name = 'pgtap/arriving' $$,
  'an upload moves from quarantine into records'
);
select lives_ok(
  $$ delete from storage.objects where bucket_id = 'quarantine' and name = 'pgtap/abandoned' $$,
  'an upload left in quarantine can be cleared'
);
select throws_ok(
  $$ truncate storage.objects $$,
  '42501', 'Stored files are never deleted (D-123).',
  'the objects table cannot be truncated'
);
select results_eq(
  $$ select bucket_id || ':' || name from storage.objects where name like 'pgtap/%' order by name $$,
  $$ values ('records:pgtap/kept'), ('records:pgtap/moved-in') $$,
  'every file in records is still there'
);

------------------------------------------------------------------------------
-- Bids
------------------------------------------------------------------------------

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000000a8', now(), 'pgtap-bidv-a', false, 'Alpha HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000000b8', now(), 'pgtap-bidv-b', false, 'Beta HOA', 'Lee', 'America/New_York');
insert into public.stored_file (id, association_id, storage_key, content_type, size_bytes, sha256, stored_at) values
  ('00000000-0000-4000-8000-00000000a8f1', '00000000-0000-4000-8000-0000000000a8', 'pgtap/bid-a', 'application/pdf', 10,
   repeat('a', 64), now()),
  ('00000000-0000-4000-8000-00000000b8f1', '00000000-0000-4000-8000-0000000000b8', 'pgtap/bid-b', 'application/pdf', 10,
   repeat('b', 64), now());
insert into public.bid_request (id, association_id, created_at, title, scope, bid_due_on, competitive_bids_required)
values
  ('00000000-0000-4000-8000-00000000a8a1', '00000000-0000-4000-8000-0000000000a8', now(),
   'Alpha landscape', 'Mowing and mulch.', '2026-12-15', 'yes'),
  ('00000000-0000-4000-8000-00000000a8a2', '00000000-0000-4000-8000-0000000000a8', now(),
   'Alpha pool', 'Resurfacing.', '2026-12-15', 'no'),
  ('00000000-0000-4000-8000-00000000b8a1', '00000000-0000-4000-8000-0000000000b8', now(),
   'Beta landscape', 'Mowing and mulch.', '2026-12-15', 'unsure');
insert into public.scope_line (id, association_id, bid_request_id, created_at, position, description) values
  ('00000000-0000-4000-8000-00000000a8c1', '00000000-0000-4000-8000-0000000000a8',
   '00000000-0000-4000-8000-00000000a8a1', now(), 1, 'Mowing'),
  ('00000000-0000-4000-8000-00000000a8c9', '00000000-0000-4000-8000-0000000000a8',
   '00000000-0000-4000-8000-00000000a8a2', now(), 1, 'Resurfacing');
insert into public.candidate (id, association_id, bid_request_id, created_at, source, business_name) values
  ('00000000-0000-4000-8000-00000000a8d1', '00000000-0000-4000-8000-0000000000a8',
   '00000000-0000-4000-8000-00000000a8a1', now(), 'incumbent', 'Gulfline Grounds LLC'),
  ('00000000-0000-4000-8000-00000000b8d1', '00000000-0000-4000-8000-0000000000b8',
   '00000000-0000-4000-8000-00000000b8a1', now(), 'manager', 'Beta Grounds');
insert into public.bid_version (
  id, association_id, bid_request_id, candidate_id, version, recorded_at, entered_by_kind, entered_by_id,
  entered_by_name, file_id, received_on, channel, amount_cents, price_basis, thirty_day_cancellation,
  general_liability, workers_comp
) values
  ('00000000-0000-4000-8000-00000000a8e1', '00000000-0000-4000-8000-0000000000a8',
   '00000000-0000-4000-8000-00000000a8a1', '00000000-0000-4000-8000-00000000a8d1', 1, now(), 'manager',
   gen_random_uuid(), 'Dana Whitfield', '00000000-0000-4000-8000-00000000a8f1', '2026-11-04', 'email', 5880000,
   'per_year', 'yes', 'on_file', 'on_file'),
  ('00000000-0000-4000-8000-00000000b8e1', '00000000-0000-4000-8000-0000000000b8',
   '00000000-0000-4000-8000-00000000b8a1', '00000000-0000-4000-8000-00000000b8d1', 1, now(), 'manager',
   gen_random_uuid(), 'Beta Manager', '00000000-0000-4000-8000-00000000b8f1', '2026-11-04', 'paper', 100000,
   'one_time', 'not_stated', 'not_provided', 'not_provided');

grant usage on schema extensions to hoa_app;

-- A version of Gulfline's Bid with these changes, as a statement to try.
create function pg_temp.gulfline_version(version int, reason text, amount bigint, basis text, file uuid)
returns text language sql as $$
  select format(
    $f$ insert into public.bid_version (
          id, association_id, bid_request_id, candidate_id, version, reason, recorded_at, entered_by_kind,
          entered_by_id, entered_by_name, file_id, received_on, channel, amount_cents, price_basis,
          thirty_day_cancellation, general_liability, workers_comp)
        values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a8', '00000000-0000-4000-8000-00000000a8a1',
                '00000000-0000-4000-8000-00000000a8d1', %s, %L, now(), 'manager', gen_random_uuid(), 'Dana Whitfield',
                %L, '2026-11-10', 'email', %s, %L, 'yes', 'on_file', 'on_file') $f$,
    version, reason, file, coalesce(amount::text, 'null'), basis)
$$;
grant execute on function pg_temp.gulfline_version to hoa_app;

------------------------------------------------------------------------------
-- As hoa_app, scoped to Alpha.
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000000a8', true);

select results_eq(
  $$ select entered_by_name from public.bid_version $$,
  $$ values ('Dana Whitfield') $$,
  'only the scoped Association''s Bids are visible'
);
select throws_ok(
  pg_temp.gulfline_version(2, 'Revised', 5700000, 'per_year', '00000000-0000-4000-8000-00000000b8f1'),
  '23503', null,
  'a Bid cannot keep another Association''s file'
);
select throws_ok(
  pg_temp.gulfline_version(2, null, 5700000, 'per_year', '00000000-0000-4000-8000-00000000a8f1'),
  '23514', null,
  'a later version gives its reason'
);
select throws_ok(
  pg_temp.gulfline_version(1, null, 5700000, 'per_year', '00000000-0000-4000-8000-00000000a8f1'),
  '23505', null,
  'a Candidate has one Bid of each version'
);
select throws_ok(
  pg_temp.gulfline_version(2, 'Revised', null, 'per_year', '00000000-0000-4000-8000-00000000a8f1'),
  '23514', null,
  'a Bid names its amount unless it is unit rates alone'
);
select lives_ok(
  pg_temp.gulfline_version(2, 'Unit rates instead', null, 'unit_rates', '00000000-0000-4000-8000-00000000a8f1'),
  'a later version, with its reason, is recorded and keeps the earlier one'
);
select throws_ok(
  $$ insert into public.bid_version (
       id, association_id, bid_request_id, candidate_id, version, reason, recorded_at, entered_by_kind, entered_by_id,
       entered_by_name, file_id, received_on, channel, amount_cents, price_basis, thirty_day_cancellation,
       general_liability, workers_comp)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a8', '00000000-0000-4000-8000-00000000a8a2',
             '00000000-0000-4000-8000-00000000a8d1', 3, 'Wrong request', now(), 'manager', gen_random_uuid(), 'Dana Whitfield',
             '00000000-0000-4000-8000-00000000a8f1', '2026-11-10', 'email', 100, 'one_time', 'yes', 'on_file',
             'on_file') $$,
  '23503', null,
  'a Bid belongs to its Candidate''s own Bid Request'
);
select throws_ok(
  $$ insert into public.bid_scope_line_mark (association_id, bid_request_id, bid_version_id, scope_line_id, mark)
     values ('00000000-0000-4000-8000-0000000000a8', '00000000-0000-4000-8000-00000000a8a1',
             '00000000-0000-4000-8000-00000000a8e1', '00000000-0000-4000-8000-00000000a8c9', 'included') $$,
  '23503', null,
  'a Bid is marked only against its own Bid Request''s Scope Lines'
);
select throws_ok(
  $$ insert into public.bid_scope_line_mark (association_id, bid_request_id, bid_version_id, scope_line_id, mark)
     values ('00000000-0000-4000-8000-0000000000a8', '00000000-0000-4000-8000-00000000a8a1',
             '00000000-0000-4000-8000-00000000a8e1', '00000000-0000-4000-8000-00000000a8c1', 'extra_cost') $$,
  '23514', null,
  'an extra cost gives its amount or rate'
);
select throws_ok(
  $$ insert into public.bid_scope_line_mark (association_id, bid_request_id, bid_version_id, scope_line_id, mark, note)
     values ('00000000-0000-4000-8000-0000000000a8', '00000000-0000-4000-8000-00000000a8a1',
             '00000000-0000-4000-8000-00000000a8e1', '00000000-0000-4000-8000-00000000a8c1', 'excluded', 'Why') $$,
  '23514', null,
  'a note goes only with Included or Extra cost'
);
select lives_ok(
  $$ insert into public.bid_scope_line_mark (association_id, bid_request_id, bid_version_id, scope_line_id, mark, note)
     values ('00000000-0000-4000-8000-0000000000a8', '00000000-0000-4000-8000-00000000a8a1',
             '00000000-0000-4000-8000-00000000a8e1', '00000000-0000-4000-8000-00000000a8c1', 'extra_cost', '$65/hr') $$,
  'a Scope Line is marked extra cost with its rate'
);
select throws_ok(
  $$ update public.bid_version set amount_cents = 1 where id = '00000000-0000-4000-8000-00000000a8e1' $$,
  '42501', null,
  'a Bid version cannot be changed; a correction is a new version'
);
select throws_ok(
  $$ update public.bid_scope_line_mark set mark = 'included' $$,
  '42501', null,
  'a Scope Line mark cannot be changed'
);
select throws_ok(
  $$ delete from public.bid_version $$, '42501', null,
  'the app role cannot delete a Bid version'
);
select throws_ok(
  $$ insert into public.bid_request_document (id, association_id, bid_request_id, file_id, title, attached_at)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a8', '00000000-0000-4000-8000-00000000a8a1',
             '00000000-0000-4000-8000-00000000b8f1', 'Smuggled scope', now()) $$,
  '23503', null,
  'a scope document cannot be another Association''s file'
);

reset role;

select * from finish();
rollback;
