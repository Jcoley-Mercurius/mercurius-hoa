-- Database boundaries for publishing the Bid List (D-010, D-046, D-122): a
-- Publish names a Bid List version of its own Association and Bid Request,
-- carries its publisher and authorising director, happens once per version, and
-- is insert-only.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(9);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000000ad', now(), 'pgtap-publish-a', false, 'Alpha HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000000bd', now(), 'pgtap-publish-b', false, 'Beta HOA', 'Lee', 'America/New_York');
insert into public.bid_request (id, association_id, created_at, title, scope, bid_due_on, competitive_bids_required)
values
  ('00000000-0000-4000-8000-00000000ada1', '00000000-0000-4000-8000-0000000000ad', now(),
   'Alpha landscape', 'Mowing and mulch.', '2026-11-15', 'yes'),
  ('00000000-0000-4000-8000-00000000ada2', '00000000-0000-4000-8000-0000000000ad', now(),
   'Alpha pool', 'Resurfacing.', '2026-11-15', 'no'),
  ('00000000-0000-4000-8000-00000000bda1', '00000000-0000-4000-8000-0000000000bd', now(),
   'Beta landscape', 'Mowing and mulch.', '2026-11-15', 'unsure');
insert into public.bid_list_version (id, association_id, bid_request_id, version, prepared_at, closed_on, cause) values
  ('00000000-0000-4000-8000-00000000adc1', '00000000-0000-4000-8000-0000000000ad',
   '00000000-0000-4000-8000-00000000ada1', 1, now(), '2026-11-17', 'bidding_closed'),
  ('00000000-0000-4000-8000-00000000bdc1', '00000000-0000-4000-8000-0000000000bd',
   '00000000-0000-4000-8000-00000000bda1', 1, now(), '2026-11-17', 'bidding_closed');
insert into public.bid_list_publication (
  bid_list_version_id, association_id, bid_request_id, published_at, publisher_id, publisher_name, authorising_director
) values ('00000000-0000-4000-8000-00000000bdc1', '00000000-0000-4000-8000-0000000000bd',
          '00000000-0000-4000-8000-00000000bda1', now(), gen_random_uuid(), 'Beta Manager', 'Beta Director');

grant usage on schema extensions to hoa_app;

------------------------------------------------------------------------------
-- As hoa_app, scoped to Alpha.
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000000ad', true);

select throws_ok(
  $$ insert into public.bid_list_publication (
       bid_list_version_id, association_id, bid_request_id, published_at, publisher_id, publisher_name, authorising_director)
     values ('00000000-0000-4000-8000-00000000adc1', '00000000-0000-4000-8000-0000000000ad',
             '00000000-0000-4000-8000-00000000ada1', now(), gen_random_uuid(), 'Dana Whitfield', ' ') $$,
  '23514', null,
  'a Publish names its authorising director'
);
select throws_ok(
  $$ insert into public.bid_list_publication (
       bid_list_version_id, association_id, bid_request_id, published_at, publisher_id, publisher_name, authorising_director)
     values ('00000000-0000-4000-8000-00000000adc1', '00000000-0000-4000-8000-0000000000ad',
             '00000000-0000-4000-8000-00000000ada2', now(), gen_random_uuid(), 'Dana Whitfield', 'Ruth Alvarez') $$,
  '23503', null,
  'a Publish names a version of its own Bid Request'
);
select lives_ok(
  $$ insert into public.bid_list_publication (
       bid_list_version_id, association_id, bid_request_id, published_at, publisher_id, publisher_name, authorising_director)
     values ('00000000-0000-4000-8000-00000000adc1', '00000000-0000-4000-8000-0000000000ad',
             '00000000-0000-4000-8000-00000000ada1', now(), gen_random_uuid(), 'Dana Whitfield', 'Ruth Alvarez') $$,
  'a Bid List version is Published with its publisher and director'
);
select throws_ok(
  $$ insert into public.bid_list_publication (
       bid_list_version_id, association_id, bid_request_id, published_at, publisher_id, publisher_name, authorising_director)
     values ('00000000-0000-4000-8000-00000000adc1', '00000000-0000-4000-8000-0000000000ad',
             '00000000-0000-4000-8000-00000000ada1', now(), gen_random_uuid(), 'Dana Whitfield', 'Ruth Alvarez') $$,
  '23505', null,
  'a version is Published once'
);
select results_eq(
  $$ select publisher_name from public.bid_list_publication $$,
  $$ values ('Dana Whitfield') $$,
  'only the scoped Association''s Publishes are visible'
);
select throws_ok(
  $$ insert into public.bid_list_publication (
       bid_list_version_id, association_id, bid_request_id, published_at, publisher_id, publisher_name, authorising_director)
     values ('00000000-0000-4000-8000-00000000bdc1', '00000000-0000-4000-8000-0000000000bd',
             '00000000-0000-4000-8000-00000000bda1', now(), gen_random_uuid(), 'Dana Whitfield', 'Ruth Alvarez') $$,
  '42501', null,
  'a Publish cannot be recorded in another Association'
);

-- ---- Insert-only ----

select throws_ok(
  $$ update public.bid_list_publication set authorising_director = 'Someone else' $$,
  '42501', null,
  'a Publish cannot be changed'
);
select throws_ok(
  $$ delete from public.bid_list_publication $$,
  '42501', null,
  'a Publish cannot be deleted'
);
select throws_ok(
  $$ truncate public.bid_list_publication $$,
  '42501', null,
  'a Publish cannot be truncated'
);

reset role;

select * from finish();
rollback;
