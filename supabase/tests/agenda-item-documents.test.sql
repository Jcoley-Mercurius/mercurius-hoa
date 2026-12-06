-- Database boundaries for Agenda Item documents and the Bid Request item
-- (D-076, D-080, D-122, L-24): a Bid Request item names a Bid Request of its own
-- Association, a document's versions and publications are insert-only and stay
-- with their Association, and a closed-session document is never posted.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(15);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000000c7', now(), 'pgtap-agenda-docs-a', false, 'Alpha HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000000d7', now(), 'pgtap-agenda-docs-b', false, 'Beta HOA', 'Lee', 'America/New_York');
insert into public.notice (id, association_id, created_at, meeting_type, meeting_kind, meeting_date, start_time, place)
values
  ('00000000-0000-4000-8000-00000000c7a1', '00000000-0000-4000-8000-0000000000c7', now(), 'board_meeting', 'regular',
   '2026-12-14', '18:30', 'Alpha Clubhouse');
insert into public.agenda_item (id, association_id, notice_id, created_at, position, title) values
  ('00000000-0000-4000-8000-00000000c7c1', '00000000-0000-4000-8000-0000000000c7',
   '00000000-0000-4000-8000-00000000c7a1', now(), 1, 'Pool resurfacing');
insert into public.agenda_item (id, association_id, notice_id, created_at, position, title, kind, closed_session_subject)
values
  ('00000000-0000-4000-8000-00000000c7c2', '00000000-0000-4000-8000-0000000000c7',
   '00000000-0000-4000-8000-00000000c7a1', now(), 2, 'Pending litigation', 'closed_session', 'attorney_litigation');
insert into public.bid_request (id, association_id, created_at, title, scope, bid_due_on, competitive_bids_required)
values
  ('00000000-0000-4000-8000-00000000c7b1', '00000000-0000-4000-8000-0000000000c7', now(),
   'Alpha landscape', 'Mowing and mulch.', '2026-12-15', 'yes'),
  ('00000000-0000-4000-8000-00000000d7b1', '00000000-0000-4000-8000-0000000000d7', now(),
   'Beta landscape', 'Mowing and mulch.', '2026-12-15', 'yes');
insert into public.stored_file (id, association_id, storage_key, content_type, size_bytes, sha256, stored_at) values
  ('00000000-0000-4000-8000-00000000c7f1', '00000000-0000-4000-8000-0000000000c7', 'pgtap/agenda-docs-a', 'application/pdf',
   10, repeat('c', 64), now());
insert into public.agenda_item_document (id, association_id, agenda_item_id, attached_at, posted, in_board_packet) values
  ('00000000-0000-4000-8000-00000000c7d1', '00000000-0000-4000-8000-0000000000c7',
   '00000000-0000-4000-8000-00000000c7c1', now(), true, true),
  ('00000000-0000-4000-8000-00000000c7d2', '00000000-0000-4000-8000-0000000000c7',
   '00000000-0000-4000-8000-00000000c7c2', now(), false, true);
insert into public.agenda_item_document_version
  (id, association_id, document_id, version, title, file_id, has_text_layer, is_tagged, added_at) values
  ('00000000-0000-4000-8000-00000000c7e1', '00000000-0000-4000-8000-0000000000c7', '00000000-0000-4000-8000-00000000c7d1',
   1, 'Pool proposal', '00000000-0000-4000-8000-00000000c7f1', true, true, now()),
  ('00000000-0000-4000-8000-00000000c7e2', '00000000-0000-4000-8000-0000000000c7', '00000000-0000-4000-8000-00000000c7d2',
   1, 'Counsel''s memo', '00000000-0000-4000-8000-00000000c7f1', true, true, now());

grant usage on schema extensions to hoa_app;

------------------------------------------------------------------------------
-- As hoa_app, scoped to Alpha.
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000000c7', true);

-- The Bid Request item (D-076)
select throws_ok(
  $$ update public.agenda_item set kind = 'bid_request' where id = '00000000-0000-4000-8000-00000000c7c1' $$,
  '23514', null,
  'a Bid Request item names its Bid Request'
);
select throws_ok(
  $$ update public.agenda_item set bid_request_id = '00000000-0000-4000-8000-00000000c7b1'
     where id = '00000000-0000-4000-8000-00000000c7c1' $$,
  '23514', null,
  'only a Bid Request item names one'
);
select throws_ok(
  $$ update public.agenda_item set kind = 'bid_request', bid_request_id = '00000000-0000-4000-8000-00000000d7b1'
     where id = '00000000-0000-4000-8000-00000000c7c1' $$,
  '23503', null,
  'a Bid Request item names a Bid Request of its own Association'
);
select lives_ok(
  $$ update public.agenda_item set kind = 'bid_request', bid_request_id = '00000000-0000-4000-8000-00000000c7b1'
     where id = '00000000-0000-4000-8000-00000000c7c1' $$,
  'a Bid Request item names one of its own'
);

-- Where a document goes (D-080)
select lives_ok(
  $$ update public.agenda_item_document set in_board_packet = false where id = '00000000-0000-4000-8000-00000000c7d1' $$,
  'where a document goes can change'
);
select throws_ok(
  $$ update public.agenda_item_document set agenda_item_id = '00000000-0000-4000-8000-00000000c7c2'
     where id = '00000000-0000-4000-8000-00000000c7d1' $$,
  '42501', null,
  'a document never moves to another item'
);

-- Versions (D-122)
select throws_ok(
  $$ insert into public.agenda_item_document_version
       (id, association_id, document_id, version, title, file_id, has_text_layer, is_tagged, added_at)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000c7', '00000000-0000-4000-8000-00000000c7d1', 1,
             'Pool proposal, again', '00000000-0000-4000-8000-00000000c7f1', true, true, now()) $$,
  '23505', null,
  'each version number is used once'
);
select lives_ok(
  $$ insert into public.agenda_item_document_version
       (id, association_id, document_id, version, title, file_id, has_text_layer, is_tagged, added_at)
     values ('00000000-0000-4000-8000-00000000c7e3', '00000000-0000-4000-8000-0000000000c7',
             '00000000-0000-4000-8000-00000000c7d1', 2, 'Pool proposal, revised', '00000000-0000-4000-8000-00000000c7f1',
             false, false, now()) $$,
  'a replacement is a new version'
);
select throws_ok(
  $$ delete from public.agenda_item_document_version $$, '42501', null,
  'versions are never deleted'
);

-- Publications (D-010, D-088, L-24)
select lives_ok(
  $$ insert into public.agenda_item_document_publication
       (document_version_id, association_id, document_id, published_at, publisher_id, publisher_name,
        authorising_director, redaction_confirmed, website_deadline, late)
     values ('00000000-0000-4000-8000-00000000c7e1', '00000000-0000-4000-8000-0000000000c7',
             '00000000-0000-4000-8000-00000000c7d1', now(), gen_random_uuid(), 'Test Manager', 'Avery Director',
             array['All of them'], '2026-12-12 23:30:00+00', false) $$,
  'a version is Published with its publisher, director, checklist and deadline'
);
select throws_ok(
  $$ insert into public.agenda_item_document_publication
       (document_version_id, association_id, document_id, published_at, publisher_id, publisher_name,
        authorising_director, redaction_confirmed, website_deadline, late)
     values ('00000000-0000-4000-8000-00000000c7e3', '00000000-0000-4000-8000-0000000000c7',
             '00000000-0000-4000-8000-00000000c7d1', now(), gen_random_uuid(), 'Test Manager', 'Avery Director',
             array['All of them'], null, true) $$,
  '23514', null,
  'a late publication has the deadline it missed'
);
select throws_ok(
  $$ insert into public.agenda_item_document_publication
       (document_version_id, association_id, document_id, published_at, publisher_id, publisher_name,
        authorising_director, redaction_confirmed, website_deadline, late)
     values ('00000000-0000-4000-8000-00000000c7e2', '00000000-0000-4000-8000-0000000000c7',
             '00000000-0000-4000-8000-00000000c7d2', now(), gen_random_uuid(), 'Test Manager', 'Avery Director',
             array['All of them'], null, false) $$,
  '23514', 'A closed-session document is never posted to the Owner Area.',
  'a closed-session document is never posted'
);
select throws_ok(
  $$ update public.agenda_item_document_publication set late = true $$, '42501', null,
  'a publication is never rewritten'
);

------------------------------------------------------------------------------
-- As hoa_app, scoped to Beta.
------------------------------------------------------------------------------

select set_config('app.association_id', '00000000-0000-4000-8000-0000000000d7', true);
select results_eq(
  $$ select count(*)::int from public.agenda_item_document_version $$,
  $$ values (0) $$,
  'another Association''s versions are not visible'
);
select results_eq(
  $$ select count(*)::int from public.agenda_item_document_publication $$,
  $$ values (0) $$,
  'another Association''s publications are not visible'
);

select * from finish();
rollback;
