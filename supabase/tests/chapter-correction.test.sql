-- Database boundaries for correcting the governing chapter (D-258, D-260):
-- only staff change it, through their function, with a reason, writing its
-- Mercurius activity entry; a condominium corrected to Chapter 720 loses its
-- timeshare flag; and a Manager re-files only a document the catalog has no
-- section for, into one that takes an ordinary document.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(14);

insert into public.association (
  id, created_at, subdomain, demo, legal_name, county, time_zone, governing_chapter, contains_timeshare_units
) values
  ('00000000-0000-4000-8000-000000000ca0', now(), 'pgtap-chapter-a', false, 'Alpha', 'Lee', 'America/New_York', '720', false),
  ('00000000-0000-4000-8000-000000000cb0', now(), 'pgtap-chapter-b', false, 'Beta', 'Lee', 'America/New_York', '718', true);
insert into staff."user" (id, name, email, two_factor_enabled) values
  ('00000000-0000-4000-8000-000000000ce0', 'Sam Staff', 'sam@pgtap-chapter.test', true);
-- Filed under Chapter 720: the declaration, which a condominium has too, and an insurance policy, which it hasn't.
insert into public.association_document (id, association_id, section, created_at) values
  ('00000000-0000-4000-8000-000000000cd1', '00000000-0000-4000-8000-000000000ca0', 'declaration', now()),
  ('00000000-0000-4000-8000-000000000cd2', '00000000-0000-4000-8000-000000000ca0', 'insurance', now());

grant usage on schema extensions to hoa_app, hoa_staff;

------------------------------------------------------------------------------
-- Staff correct the chapter
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-000000000ca0', true);
select throws_ok(
  $$ update public.association set governing_chapter = '718' $$,
  '42501', null,
  'a Manager can''t change the chapter'
);
reset role;

set local role hoa_staff;
select throws_ok(
  $$ select staff_console.change_governing_chapter(
       '00000000-0000-4000-8000-000000000ce0', now(), '00000000-0000-4000-8000-000000000ca0', '718', '  ') $$,
  '23514', null,
  'the correction needs a reason'
);
select throws_ok(
  $$ select staff_console.change_governing_chapter(
       '00000000-0000-4000-8000-000000000ce0', now(), '00000000-0000-4000-8000-000000000ca0', '720', 'Checked') $$,
  '23514', null,
  'the chapter must change'
);
select throws_ok(
  $$ select staff_console.change_governing_chapter(
       gen_random_uuid(), now(), '00000000-0000-4000-8000-000000000ca0', '718', 'Checked') $$,
  '42501', null,
  'only a staff member corrects it'
);
select lives_ok(
  $$ select staff_console.change_governing_chapter(
       '00000000-0000-4000-8000-000000000ce0', now(), '00000000-0000-4000-8000-000000000ca0', '718', ' A condominium. ') $$,
  'staff correct a Chapter 720 Association to a condominium'
);
select lives_ok(
  $$ select staff_console.change_governing_chapter(
       '00000000-0000-4000-8000-000000000ce0', now(), '00000000-0000-4000-8000-000000000cb0', '720', 'Not a condominium.') $$,
  'staff correct a condominium to Chapter 720'
);
reset role;

select results_eq(
  $$ select subdomain, governing_chapter, contains_timeshare_units from public.association
     where subdomain like 'pgtap-chapter-%' order by subdomain $$,
  $$ values ('pgtap-chapter-a', '718', false), ('pgtap-chapter-b', '720', false) $$,
  'the chapter is corrected, and a former condominium contains no timeshare units'
);
select results_eq(
  $$ select actor_kind, actor_name, command, detail from public.audit_log
     where association_id in ('00000000-0000-4000-8000-000000000ca0', '00000000-0000-4000-8000-000000000cb0')
     order by association_id $$,
  $$ values
       ('staff', 'Sam Staff', 'association.change_chapter',
        '{"from": "720", "to": "718", "reason": "A condominium.", "timeshareCleared": false}'::jsonb),
       ('staff', 'Sam Staff', 'association.change_chapter',
        '{"from": "718", "to": "720", "reason": "Not a condominium.", "timeshareCleared": true}'::jsonb) $$,
  'each correction is Mercurius activity, with its reason'
);

------------------------------------------------------------------------------
-- Managers re-file what the catalog has no section for
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-000000000ca0', true);
select throws_ok(
  $$ update public.association_document set section = 'other_documents'
     where id = '00000000-0000-4000-8000-000000000cd1' $$,
  '23514', 'Only a document filed outside the Association''s document catalog is re-filed.',
  'a document already in the catalog isn''t re-filed'
);
select throws_ok(
  $$ update public.association_document set section = 'retention_rules'
     where id = '00000000-0000-4000-8000-000000000cd2' $$,
  '23514', null,
  'nor into a section the catalog doesn''t have'
);
select throws_ok(
  $$ update public.association_document set section = 'budgets'
     where id = '00000000-0000-4000-8000-000000000cd2' $$,
  '23514', null,
  'nor into a section whose documents carry more than an ordinary one'
);
select lives_ok(
  $$ update public.association_document set section = 'other_documents'
     where id = '00000000-0000-4000-8000-000000000cd2' $$,
  'the insurance policy is re-filed under Other documents'
);
select throws_ok(
  $$ update public.association_document set created_at = now()
     where id = '00000000-0000-4000-8000-000000000cd2' $$,
  '42501', null,
  'nothing else about a document changes'
);
reset role;

select is(
  (select section::text from public.association_document where id = '00000000-0000-4000-8000-000000000cd2'),
  'other_documents',
  'it stays the same document, in its new section'
);

select * from finish();
rollback;
