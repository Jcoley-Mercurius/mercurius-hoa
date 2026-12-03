-- Database boundaries for the Roster (D-056, D-059, D-061, D-122): Parcels,
-- owners, representatives and holds stay with their Association; a parcel
-- identification and an owner's name are each on the Roster once, matched as
-- the CSV diff matches them; a notice e-mail is held only with its consent, and
-- a revocation keeps the dates without the address;
-- nothing can be deleted; and the audit log holds no Roster contact values.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(27);

insert into public.association (id, created_at, subdomain, demo, legal_name, county, time_zone) values
  ('00000000-0000-4000-8000-0000000000ad', now(), 'pgtap-roster-a', false, 'Alpha HOA', 'Lee', 'America/New_York'),
  ('00000000-0000-4000-8000-0000000000bd', now(), 'pgtap-roster-b', false, 'Beta HOA', 'Lee', 'America/New_York');
insert into public.roster_parcel (id, association_id, created_at, parcel_identification, property_address) values
  ('00000000-0000-4000-8000-0000000bd001', '00000000-0000-4000-8000-0000000000bd', now(),
   '99-45-24-01-00001.0010', '1 Beta Way');
insert into public.roster_owner (id, association_id, created_at, name, mailing_address) values
  ('00000000-0000-4000-8000-0000000bd101', '00000000-0000-4000-8000-0000000000bd', now(), 'Beta Owner', '1 Beta Way');

grant usage on schema extensions to hoa_app;

------------------------------------------------------------------------------
-- As hoa_app, scoped to Alpha.
------------------------------------------------------------------------------

set local role hoa_app;
select set_config('app.association_id', '00000000-0000-4000-8000-0000000000ad', true);

-- ---- Recording Parcels, owners, representatives and holds ----

select lives_ok(
  $$ insert into public.roster_parcel (id, association_id, created_at, parcel_identification, property_address)
     values ('00000000-0000-4000-8000-0000000ad001', '00000000-0000-4000-8000-0000000000ad', now(),
             '99-45-24-01-00001.0010', '1 Egret Run');
     insert into public.roster_owner (
       id, association_id, created_at, name, mailing_address, notice_email, email_consented_on,
       email_consent_source, telephone)
     values ('00000000-0000-4000-8000-0000000ad101', '00000000-0000-4000-8000-0000000000ad', now(), 'Maria Mendez',
             '1 Egret Run', 'Maria.Mendez@example.com', '2026-03-02', 'Signed consent form', '(239) 555-0101');
     insert into public.roster_owner (id, association_id, created_at, name, mailing_address)
     values ('00000000-0000-4000-8000-0000000ad102', '00000000-0000-4000-8000-0000000000ad', now(),
             'Sandpiper Holdings LLC', 'PO Box 9');
     insert into public.roster_representative (id, association_id, owner_id, added_at, name, basis)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000ad', '00000000-0000-4000-8000-0000000ad102', now(),
             'Daniel Price', 'Managing member');
     insert into public.roster_holding (id, association_id, parcel_id, owner_id, started_at)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000ad', '00000000-0000-4000-8000-0000000ad001',
             '00000000-0000-4000-8000-0000000ad101', now()),
            (gen_random_uuid(), '00000000-0000-4000-8000-0000000000ad', '00000000-0000-4000-8000-0000000ad001',
             '00000000-0000-4000-8000-0000000ad102', now()) $$,
  'a Manager''s transaction records a jointly held Parcel, its owners and an entity''s representative'
);
select results_eq(
  $$ select name from public.roster_owner order by name $$,
  $$ values ('Maria Mendez'), ('Sandpiper Holdings LLC') $$,
  'only the scoped Association''s owners are visible'
);
select is_empty(
  $$ select 1 from public.roster_parcel where property_address = '1 Beta Way' $$,
  'another Association''s Parcels are not visible'
);
select throws_ok(
  $$ insert into public.roster_owner (id, association_id, created_at, name, mailing_address)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000bd', now(), 'Intruder', 'Nowhere') $$,
  '42501', null,
  'an owner cannot be recorded in another Association'
);

-- ---- Each Parcel and owner once, matched as the diff matches ----

select throws_ok(
  $$ insert into public.roster_parcel (id, association_id, created_at, parcel_identification, property_address)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000ad', now(), ' 99-45-24-01-00001.0010 ', '1 Egret Run') $$,
  '23505', null,
  'a parcel identification is on the Roster once, ignoring spaces'
);
select lives_ok(
  $$ insert into public.roster_parcel (id, association_id, created_at, parcel_identification, property_address)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000ad', now(), '99-45-24-01-00002.0010', '2 Egret Run') $$,
  'another Parcel is added, though Beta already uses the first one''s identification'
);
select throws_ok(
  $$ insert into public.roster_owner (id, association_id, created_at, name, mailing_address)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000ad', now(), 'maria   MENDEZ', 'Elsewhere') $$,
  '23505', null,
  'an owner''s name is on the Roster once, ignoring case and extra spaces'
);
select throws_ok(
  $$ insert into public.roster_holding (id, association_id, parcel_id, owner_id, started_at)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000ad', '00000000-0000-4000-8000-0000000ad001',
             '00000000-0000-4000-8000-0000000ad101', now()) $$,
  '23505', null,
  'an owner holds a Parcel once at a time'
);
select throws_ok(
  $$ insert into public.roster_holding (id, association_id, parcel_id, owner_id, started_at)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000ad', '00000000-0000-4000-8000-0000000bd001',
             '00000000-0000-4000-8000-0000000ad101', now()) $$,
  '23503', null,
  'a hold is on a Parcel of the same Association'
);

-- ---- A notice e-mail only with its consent (D-061) ----

select throws_ok(
  $$ insert into public.roster_owner (id, association_id, created_at, name, mailing_address, notice_email)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000ad', now(), 'Lee Chen', '3 Egret Run',
             'lee@example.com') $$,
  '23514', null,
  'a notice e-mail without its consent date and source is refused'
);

-- ---- A revocation deletes the address and keeps the dates (D-061, § 720.303(4)(a)7) ----

insert into public.roster_owner (
  id, association_id, created_at, name, mailing_address, notice_email, email_consented_on, email_consent_source)
values ('00000000-0000-4000-8000-0000000ad103', '00000000-0000-4000-8000-0000000000ad', now(), 'Ida Lin',
        '1 Wood Stork Way', 'ida.lin@example.com', '2026-01-22', 'Signed consent form');

select throws_ok(
  $$ update public.roster_owner set email_consent_revoked_on = '2026-11-12', email_revocation_source = 'Letter'
     where id = '00000000-0000-4000-8000-0000000ad103' $$,
  '23514', null,
  'a revoked consent cannot keep its address'
);
select throws_ok(
  $$ update public.roster_owner
     set notice_email = null, email_consent_revoked_on = '2026-01-21', email_revocation_source = 'Letter'
     where id = '00000000-0000-4000-8000-0000000ad103' $$,
  '23514', null,
  'a revocation cannot come before the consent it revokes'
);
select lives_ok(
  $$ update public.roster_owner
     set notice_email = null, email_consent_revoked_on = '2026-11-12', email_revocation_source = 'Letter'
     where id = '00000000-0000-4000-8000-0000000ad103' $$,
  'a revocation clears the address and records its date and how it came'
);
select throws_ok(
  $$ update public.roster_owner set email_consented_on = null, email_consent_source = null
     where id = '00000000-0000-4000-8000-0000000ad103' $$,
  '23514', null,
  'a revoked consent keeps its dates'
);
select throws_ok(
  $$ insert into public.roster_owner (
       id, association_id, created_at, name, mailing_address, email_consented_on, email_consent_source)
     values (gen_random_uuid(), '00000000-0000-4000-8000-0000000000ad', now(), 'Ada Okafor', '2 Egret Run',
             '2026-01-22', 'Signed consent form') $$,
  '23514', null,
  'consent dates without an address are only a revocation''s'
);

-- ---- Changes are what the edits need; nothing is deleted ----

select lives_ok(
  $$ update public.roster_holding set ended_at = now() where owner_id = '00000000-0000-4000-8000-0000000ad102';
     update public.roster_parcel set removed_at = now() where id = '00000000-0000-4000-8000-0000000ad001' $$,
  'a hold can end and a Parcel can be taken off'
);
select throws_ok(
  $$ update public.roster_holding set owner_id = '00000000-0000-4000-8000-0000000ad102' $$,
  '42501', null,
  'a hold cannot be moved to another owner'
);
select throws_ok(
  $$ update public.roster_parcel set created_at = now() $$,
  '42501', null,
  'when a Parcel was recorded cannot be changed'
);
select throws_ok(
  $$ delete from public.roster_owner $$,
  '42501', null,
  'an owner cannot be deleted'
);
select throws_ok(
  $$ delete from public.roster_holding $$,
  '42501', null,
  'a hold cannot be deleted'
);
select throws_ok(
  $$ truncate public.roster_parcel, public.roster_owner, public.roster_representative, public.roster_holding $$,
  '42501', null,
  'none of them can be truncated'
);

-- ---- The audit log holds no Roster contact values (D-061, D-122) ----

select lives_ok(
  $$ insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
     values ('00000000-0000-4000-8000-0000000000ad', now(), 'manager', gen_random_uuid(), 'Dana Whitfield',
             'roster.edit_owner', '{"owner": "Maria Mendez", "changes": {"noticeEmail": "changed", "telephone": "added"}}') $$,
  'an entry may say that an e-mail or telephone changed'
);
select throws_ok(
  $$ insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
     values ('00000000-0000-4000-8000-0000000000ad', now(), 'manager', gen_random_uuid(), 'Dana Whitfield',
             'roster.edit_owner', '{"changes": {"noticeEmail": {"to": "maria.mendez@EXAMPLE.com"}}}') $$,
  '23514', null,
  'an entry holding a Roster e-mail address, in any case, is refused'
);
select throws_ok(
  $$ insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
     values ('00000000-0000-4000-8000-0000000000ad', now(), 'manager', gen_random_uuid(), 'Dana Whitfield',
             'roster.edit_owner', '{"owner": "Maria Mendez", "telephone": "(239) 555-0101"}') $$,
  '23514', null,
  'an entry holding a Roster telephone number is refused'
);
select lives_ok(
  $$ insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
     values ('00000000-0000-4000-8000-0000000000ad', now(), 'manager', gen_random_uuid(), 'Dana Whitfield',
             'bid_request.add_candidate', '{"businessName": "Mendez Lawn Care", "phone": "(239) 555-0101"}') $$,
  'another record''s number may be the same as an owner''s: a Vendor run by an owner'
);

reset role;

------------------------------------------------------------------------------
-- Across every Association, after whatever the app has written
------------------------------------------------------------------------------

select is_empty(
  $$ select a.id
     from public.audit_log a
     join public.roster_owner o on o.association_id = a.association_id
     where a.command like 'roster.%'
       and ((o.notice_email is not null and strpos(lower(a.detail::text), lower(o.notice_email)) > 0)
         or (o.telephone is not null and strpos(a.detail::text, o.telephone) > 0)) $$,
  'no Roster audit entry holds any Roster e-mail address or telephone number'
);
select results_eq(
  $$ select command from public.audit_log
     where association_id = '00000000-0000-4000-8000-0000000000ad' order by id $$,
  $$ values ('roster.edit_owner'), ('bid_request.add_candidate') $$,
  'only the entries without Roster contact values were kept'
);

select * from finish();
rollback;
