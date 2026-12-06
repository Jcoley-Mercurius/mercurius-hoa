-- Database boundaries for agenda flags, item kinds, emergencies and Agenda Item
-- documents (D-076, D-078, D-122, L-24): each kind and flag carries what it
-- needs, an emergency carries its reason, and a document and its versions stay
-- with their own Association and are never rewritten or deleted.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(17);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000000a6', now(), 'pgtap-flags-a', false, 'Alpha HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000000b6', now(), 'pgtap-flags-b', false, 'Beta HOA', 'Lee', 'America/New_York');
insert into public.notice (id, association_id, created_at, meeting_type, meeting_kind, meeting_date, start_time, place)
values
  ('00000000-0000-4000-8000-00000000a6a1', '00000000-0000-4000-8000-0000000000a6', now(), 'board_meeting', 'regular',
   '2026-12-14', '18:30', 'Alpha Clubhouse'),
  ('00000000-0000-4000-8000-00000000b6b1', '00000000-0000-4000-8000-0000000000b6', now(), 'board_meeting', 'regular',
   '2026-12-14', '18:30', 'Beta Clubhouse');
insert into public.agenda_item (id, association_id, notice_id, created_at, position, title) values
  ('00000000-0000-4000-8000-00000000a6c1', '00000000-0000-4000-8000-0000000000a6',
   '00000000-0000-4000-8000-00000000a6a1', now(), 1, 'Call to order'),
  ('00000000-0000-4000-8000-00000000b6c1', '00000000-0000-4000-8000-0000000000b6',
   '00000000-0000-4000-8000-00000000b6b1', now(), 1, 'Call to order');
insert into public.stored_file (id, association_id, storage_key, content_type, size_bytes, sha256, stored_at) values
  ('00000000-0000-4000-8000-00000000a6f1', '00000000-0000-4000-8000-0000000000a6', 'pgtap/flags-a', 'application/pdf', 10,
   repeat('a', 64), now()),
  ('00000000-0000-4000-8000-00000000b6f1', '00000000-0000-4000-8000-0000000000b6', 'pgtap/flags-b', 'application/pdf', 10,
   repeat('b', 64), now());
insert into public.agenda_item_document (id, association_id, agenda_item_id, attached_at, posted, in_board_packet) values
  ('00000000-0000-4000-8000-00000000b6d1', '00000000-0000-4000-8000-0000000000b6',
   '00000000-0000-4000-8000-00000000b6c1', now(), false, true);
insert into public.agenda_item_document_version
  (id, association_id, document_id, version, title, file_id, has_text_layer, is_tagged, added_at) values
  (gen_random_uuid(), '00000000-0000-4000-8000-0000000000b6', '00000000-0000-4000-8000-00000000b6d1', 1,
   'Beta contract', '00000000-0000-4000-8000-00000000b6f1', true, true, now());

grant usage on schema extensions to hoa_app;

------------------------------------------------------------------------------
-- As hoa_app, scoped to Alpha.
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000000a6', true);

-- Kinds and flags (D-076)
select throws_ok(
  $$ update public.agenda_item set kind = 'closed_session' where id = '00000000-0000-4000-8000-00000000a6c1' $$,
  '23514', null,
  'a closed session names its subject'
);
select throws_ok(
  $$ update public.agenda_item set closed_session_subject = 'personnel' where id = '00000000-0000-4000-8000-00000000a6c1' $$,
  '23514', null,
  'only a closed session has a subject'
);
select lives_ok(
  $$ update public.agenda_item set kind = 'closed_session', closed_session_subject = 'attorney_litigation'
     where id = '00000000-0000-4000-8000-00000000a6c1' $$,
  'a closed session with its subject is kept'
);
select throws_ok(
  $$ update public.agenda_item set kind = 'manager_conflict', closed_session_subject = null,
       conflict_disclosure = 'The Manager owns the vendor.'
     where id = '00000000-0000-4000-8000-00000000a6c1' $$,
  '23514', null,
  'a conflict item has a description of the proposed activity'
);
select throws_ok(
  $$ update public.agenda_item set kind = 'manager_conflict', closed_session_subject = null,
       description = 'Award the pressure-washing contract.'
     where id = '00000000-0000-4000-8000-00000000a6c1' $$,
  '23514', null,
  'a conflict item discloses the possible conflict'
);
select lives_ok(
  $$ update public.agenda_item set kind = 'manager_conflict', closed_session_subject = null,
       description = 'Award the pressure-washing contract.', conflict_disclosure = 'The Manager owns the vendor.'
     where id = '00000000-0000-4000-8000-00000000a6c1' $$,
  'a conflict item with its description and disclosure is kept'
);
select throws_ok(
  $$ update public.agenda_item set assessment = 'special' where id = '00000000-0000-4000-8000-00000000a6c1' $$,
  '23514', null,
  'an Assessment flag states the nature of the assessment'
);
select throws_ok(
  $$ update public.agenda_item set assessment_nature = '$300 per parcel' where id = '00000000-0000-4000-8000-00000000a6c1' $$,
  '23514', null,
  'a nature needs the Assessment flag'
);

-- Emergencies (D-078)
select throws_ok(
  $$ update public.notice set meeting_kind = 'emergency' where id = '00000000-0000-4000-8000-00000000a6a1' $$,
  '23514', null,
  'an emergency states its reason'
);
select throws_ok(
  $$ update public.notice set emergency_reason = 'Flooding.' where id = '00000000-0000-4000-8000-00000000a6a1' $$,
  '23514', null,
  'a regular meeting has no emergency reason'
);
select lives_ok(
  $$ update public.notice set meeting_kind = 'emergency', emergency_reason = 'Flooding.'
     where id = '00000000-0000-4000-8000-00000000a6a1' $$,
  'an emergency with its reason is kept'
);

-- Documents on an Agenda Item
select results_eq(
  $$ select count(*)::int from public.agenda_item_document $$,
  $$ values (0) $$,
  'another Association''s documents are not visible'
);
select lives_ok(
  $$ insert into public.agenda_item_document (id, association_id, agenda_item_id, attached_at, posted, in_board_packet)
     values ('00000000-0000-4000-8000-00000000a6d1', '00000000-0000-4000-8000-0000000000a6',
             '00000000-0000-4000-8000-00000000a6c1', now(), false, true) $$,
  'a document attaches to an item of its own Association'
);
select throws_ok(
  $$ insert into public.agenda_item_document_version
       (id, association_id, document_id, version, title, file_id, has_text_layer, is_tagged, added_at)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a6', '00000000-0000-4000-8000-00000000a6d1', 1,
             'Borrowed file', '00000000-0000-4000-8000-00000000b6f1', true, true, now()) $$,
  '23503', null,
  'a document''s file belongs to its own Association'
);
select lives_ok(
  $$ insert into public.agenda_item_document_version
       (id, association_id, document_id, version, title, file_id, has_text_layer, is_tagged, added_at)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000a6', '00000000-0000-4000-8000-00000000a6d1', 1,
             'Proposed contract', '00000000-0000-4000-8000-00000000a6f1', true, true, now()) $$,
  'its version carries a file of its own Association'
);
select throws_ok(
  $$ update public.agenda_item_document_version set title = 'Renamed' $$,
  '42501', null,
  'a document is never rewritten, only replaced by a new version or taken off its item'
);
select throws_ok(
  $$ delete from public.agenda_item_document $$, '42501', null,
  'documents are never deleted'
);

select * from finish();
rollback;
