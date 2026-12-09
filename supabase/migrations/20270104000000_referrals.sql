-- Referrals (D-029, D-030, D-034, D-103 to D-107, D-109, D-111, D-112, D-114,
-- D-121; ADR-0001).
--
-- * Mercurius Staff refer a Marketplace Vendor to an Open Bid Request through
--   staff_console.make_referral. It copies the Vendor record's current details
--   into a new Candidate of the Association, whose source is referral (D-104).
-- * The Association keeps the Referral: who made it, when, the Marketplace ID,
--   website and services, and the day it was checked, for "Approved and active on
--   Mercurius Marketplace as of <date>" (D-105). Managers read it; only the
--   function writes it.
-- * Mercurius keeps the eligibility check (D-105): Marketplace active, the nine
--   checklist items current, the licence and insurance expiry dates, the Referral
--   Terms version and acceptance it relied on (D-112) and any warnings. It is in
--   the mercurius schema, so the Workspace role can't read it (D-190).
-- * A Referral matching any Candidate already on the Bid Request by normalised
--   business name, e-mail or telephone is refused without saying which (D-106).
--   The match keys are generated on every Candidate, so the function can refuse
--   one without the Staff Console role ever reading a Candidate.
-- * The introduction e-mail goes to the Vendor, copying the Manager, with
--   Reply-To set to the Manager (D-107). It is recorded in the same transaction.
-- * Staff see their own Referrals on the Referral Request: each one's status, its
--   own Bids and the outcome, never who was selected instead (D-103, ADR-0001).
--
-- 'referral' is a new candidate_source value, so nothing parsed in this
-- migration's own transaction may name it: views and SQL functions find referred
-- Candidates through public.referral, and only PL/pgSQL bodies, which are parsed
-- when they first run, use the value.

alter type public.candidate_source add value 'referral';

------------------------------------------------------------------------------
-- Matching a Vendor against the Candidates already on a Bid Request (D-106)
------------------------------------------------------------------------------

-- A business name as it is compared: case, punctuation and spacing aside, "&" as
-- "and", without a leading "The" or trailing legal forms such as Inc., LLC or Co.
-- So "Caloosa Turf & Tree Co." and "caloosa turf and tree company" match.
create function public.business_match_key(p_name text) returns text
  language plpgsql immutable
  set search_path = ''
as $$
declare
  v_name text := lower(coalesce(p_name, ''));
  v_whole text;
begin
  v_name := replace(v_name, '&', ' and ');
  -- Apostrophes and full stops join what they sit between: L.L.C. is llc, Bob's is bobs.
  v_name := regexp_replace(v_name, '[''’.]', '', 'g');
  v_name := btrim(regexp_replace(v_name, '[^[:alnum:]]+', ' ', 'g'));
  v_whole := v_name;
  v_name := regexp_replace(v_name, '^the ', '');
  v_name := regexp_replace(
    v_name,
    '( (inc|incorporated|llc|llp|lp|ltd|limited|corp|corporation|co|company|pa|pllc|plc))+$',
    ''
  );
  -- A name that is nothing but those words is compared whole.
  if btrim(v_name) = '' then
    v_name := v_whole;
  end if;
  return nullif(btrim(v_name), '');
end
$$;

-- A telephone number as it is compared: its digits, without an extension or a
-- leading US country code. Fewer than seven digits isn't a number to match on.
create function public.phone_match_key(p_phone text) returns text
  language plpgsql immutable
  set search_path = ''
as $$
declare
  v_digits text := regexp_replace(
    regexp_replace(lower(coalesce(p_phone, '')), '\s*(x|ext\.?|extension)\s*[0-9]+\s*$', ''),
    '[^0-9]', '', 'g'
  );
begin
  if length(v_digits) = 11 and left(v_digits, 1) = '1' then
    return substr(v_digits, 2);
  end if;
  return case when length(v_digits) >= 7 then v_digits end;
end
$$;

-- The keys a Vendor is matched on: two Vendors are the same when any key is shared.
create function public.vendor_match_keys(p_business_name text, p_email text, p_phone text) returns text[]
  language plpgsql immutable
  set search_path = ''
as $$
begin
  return array_remove(
    array[
      'name:' || public.business_match_key(p_business_name),
      'email:' || nullif(lower(btrim(coalesce(p_email, ''))), ''),
      'phone:' || public.phone_match_key(p_phone)
    ],
    null
  );
end
$$;

revoke all on function public.business_match_key(text) from public;
revoke all on function public.phone_match_key(text) from public;
revoke all on function public.vendor_match_keys(text, text, text) from public;
-- Pure functions: the Workspace reads the generated keys, and tests call them.
grant execute on function public.business_match_key(text) to hoa_app;
grant execute on function public.phone_match_key(text) to hoa_app;
grant execute on function public.vendor_match_keys(text, text, text) to hoa_app;

alter table public.candidate
  add column match_keys text[] not null generated always as (public.vendor_match_keys(business_name, email, phone)) stored;

------------------------------------------------------------------------------
-- The Referral, as the Association keeps it (D-104, D-105, D-111)
------------------------------------------------------------------------------

create table public.referral (
  -- The Candidate the Referral made: one Referral per Candidate.
  candidate_id uuid primary key,
  association_id uuid not null,
  bid_request_id uuid not null,
  referral_request_id uuid not null,
  made_at timestamptz not null,
  -- The staff member who made it (D-111), named as in the audit log.
  staff_id uuid not null,
  staff_name text not null check (btrim(staff_name) <> ''),
  -- Copied from the Vendor record with the Candidate's contact details (D-104).
  marketplace_id text not null check (btrim(marketplace_id) <> ''),
  website text check (btrim(website) <> ''),
  services text not null check (btrim(services) <> ''),
  -- The day staff checked it, on Mercurius's calendar: "Approved and active on
  -- Mercurius Marketplace as of <date>" (D-105).
  approved_on date not null,

  foreign key (association_id, bid_request_id, candidate_id)
    references public.candidate (association_id, bid_request_id, id),
  foreign key (association_id, bid_request_id, referral_request_id)
    references public.referral_request (association_id, bid_request_id, id)
);

create index referral_by_request on public.referral (referral_request_id, made_at);

alter table public.referral enable row level security;

create policy referral_in_scope on public.referral
  for select to hoa_app
  using (association_id = public.current_association_id());

-- Managers read it; only staff_console.make_referral writes it.
grant select on public.referral to hoa_app;
revoke insert, update, delete, truncate on public.referral from hoa_app;
revoke all on public.referral from anon, authenticated, service_role;

------------------------------------------------------------------------------
-- The eligibility check, as Mercurius keeps it (D-105, D-112, D-187)
------------------------------------------------------------------------------

create table mercurius.referral_check (
  -- The Referral it was made for.
  candidate_id uuid primary key references public.referral (candidate_id),
  association_id uuid not null,
  referral_request_id uuid not null,
  vendor_id uuid not null,
  demo boolean not null,
  -- The version of the Vendor's details copied into the Candidate.
  vendor_details_id bigint not null references mercurius.vendor_details (id),
  checked_at timestamptz not null,
  -- The check's date, on Mercurius's calendar.
  checked_on date not null,
  staff_id uuid not null,
  staff_name text not null check (btrim(staff_name) <> ''),

  -- What staff confirmed on Marketplace: both must be so for a Referral.
  marketplace_active boolean not null check (marketplace_active),
  checklist_current boolean not null check (checklist_current),
  -- Entered from Marketplace. One that has passed is refused.
  licence_expires_on date not null check (licence_expires_on >= checked_on),
  insurance_expires_on date not null check (insurance_expires_on >= checked_on),
  -- The current Referral Terms and the Vendor's acceptance of them: the fee's
  -- rate is the one in this version (D-112).
  terms_id uuid not null,
  acceptance_id uuid not null,
  -- What staff were warned of, such as an expiry before the desired start.
  warnings text[] not null default '{}'
    check (array_position(warnings, null) is null and array_position(warnings, '') is null),

  -- A demo Vendor is checked against demo terms, and a real one against real terms.
  foreign key (vendor_id, demo) references mercurius.vendor (id, demo),
  foreign key (terms_id, demo) references mercurius.referral_terms (id, demo),
  foreign key (acceptance_id, vendor_id) references mercurius.referral_terms_acceptance (id, vendor_id)
);

create index referral_check_by_vendor on mercurius.referral_check (vendor_id, checked_at desc);

create trigger referral_check_insert_only before update or delete on mercurius.referral_check
  for each row execute function mercurius.refuse_change();
create trigger referral_check_never_truncated before truncate on mercurius.referral_check
  for each statement execute function mercurius.refuse_change();

revoke all on mercurius.referral_check from hoa_app, hoa_staff_auth, hoa_people_auth, anon, authenticated, service_role, public;
-- The Vendor record shows each check from the Referral on (D-187).
grant select on mercurius.referral_check to hoa_staff;

------------------------------------------------------------------------------
-- What Mercurius Staff see of their own Referrals (D-103, D-110; ADR-0001)
------------------------------------------------------------------------------

-- Each Referral with its Candidate's status and the outcome for it alone:
-- selected, with the first-year Contract value; not selected; or the Bid Request
-- cancelled. Never who was selected instead, nor the Not considered reason.
--
-- No grant: staff read it only through open_referral_request, which logs the view.
create view staff_console.referral_made as
select
  r.candidate_id,
  r.referral_request_id,
  r.association_id,
  c.business_name,
  r.marketplace_id,
  r.made_at,
  r.staff_name,
  r.approved_on,
  case when c.not_considered_at is not null then 'not_considered' else c.outcome::text end as status,
  case
    when b.state::text = 'cancelled' then 'cancelled'
    when s.candidate_id is null then null
    when s.candidate_id = r.candidate_id then 'selected'
    else 'not_selected'
  end as outcome,
  case when s.candidate_id = r.candidate_id then s.first_year_value_cents end as first_year_value_cents
from public.referral r
join public.candidate c on c.id = r.candidate_id
join public.bid_request b on b.id = r.bid_request_id
-- The Selection that stands, if any.
left join lateral (
  select sel.candidate_id, sel.first_year_value_cents
  from public.selection sel
  where sel.bid_request_id = r.bid_request_id
    and not exists (select 1 from public.selection_undo u where u.selection_id = sel.id)
  limit 1
) s on true;

-- Each referred Candidate's own Bid versions, oldest first.
create view staff_console.referral_bid as
select
  r.candidate_id,
  v.version::integer as version,
  v.received_on,
  v.amount_cents,
  v.price_basis::text as price_basis,
  v.recorded_at
from public.referral r
join public.bid_version v on v.candidate_id = r.candidate_id;

revoke all on staff_console.referral_made, staff_console.referral_bid
  from public, anon, authenticated, service_role, hoa_staff, hoa_app;

-- The Referral Request as staff see it, now with who asked (a Manager, a setup
-- fact) and how many Referrals it has had. Both are added at the end.
create or replace view staff_console.referral_request as
select
  r.id,
  r.association_id,
  r.bid_request_id,
  coalesce(a.display_name, a.legal_name) as association_name,
  a.demo,
  coalesce(w.shared_title, b.title) as title,
  b.state::text as state,
  r.requested_at,
  w.withdrawn_at,
  w.reason as withdrawal_reason,
  n.answered_at as no_fit_at,
  n.reason as no_fit_reason,
  b.state in ('contracted', 'cancelled') as closed_out,
  case when b.state not in ('contracted', 'cancelled') then coalesce(w.shared_scope, b.scope) end as scope,
  case when b.state not in ('contracted', 'cancelled') then coalesce(w.shared_bid_due_on, b.bid_due_on) end as bid_due_on,
  case when b.state not in ('contracted', 'cancelled') then
    case when w.referral_request_id is null then b.desired_start_on else w.shared_desired_start_on end
  end as desired_start_on,
  case when b.state not in ('contracted', 'cancelled') then a.county end as county,
  case when b.state not in ('contracted', 'cancelled') then r.community_zip end as community_zip,
  r.requested_by_id,
  (select count(*) from public.referral m where m.referral_request_id = r.id)::integer as referrals
from public.referral_request r
join public.bid_request b on b.id = r.bid_request_id
join public.association a on a.id = r.association_id
left join public.referral_request_withdrawal w on w.referral_request_id = r.id
left join public.referral_no_fit n on n.referral_request_id = r.id;

-- The queue says whether a request has had Referrals, so it isn't left waiting.
create or replace view staff_console.referral_queue as
select
  v.id,
  v.association_id,
  v.association_name,
  v.demo,
  v.title,
  v.state,
  v.requested_at,
  v.bid_due_on,
  v.withdrawn_at,
  v.no_fit_at,
  v.referrals
from staff_console.referral_request v;

-- As before, with its Referrals: each one's status, Bids and outcome.
create or replace function staff_console.open_referral_request(p_staff_id uuid, p_now timestamptz, p_referral_request_id uuid)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text := staff_console.acting_staff_name(p_staff_id);
  v_request staff_console.referral_request;
begin
  select * into v_request from staff_console.referral_request v where v.id = p_referral_request_id;
  if v_request.id is null then
    raise exception 'There is no such Referral Request' using errcode = 'no_data_found';
  end if;

  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values (
    v_request.association_id, p_now, 'staff', p_staff_id, v_staff_name, 'referral_request.view',
    jsonb_build_object(
      'referralRequestId', v_request.id, 'bidRequestId', v_request.bid_request_id, 'title', v_request.title
    )
  );

  return to_jsonb(v_request)
    || jsonb_build_object(
      'scope_lines', coalesce((
        select jsonb_agg(l.description order by l.position)
        from staff_console.referral_request_scope_line l
        where l.referral_request_id = v_request.id
      ), '[]'::jsonb),
      'documents', coalesce((
        select jsonb_agg(
          jsonb_build_object('id', d.document_id, 'title', d.title, 'content_type', d.content_type, 'size_bytes', d.size_bytes)
          order by d.title, d.document_id
        )
        from staff_console.referral_request_document d
        where d.referral_request_id = v_request.id
      ), '[]'::jsonb),
      'referrals_made', coalesce((
        select jsonb_agg(
          to_jsonb(m) || jsonb_build_object(
            'bids', coalesce((
              select jsonb_agg(to_jsonb(b) - 'candidate_id' order by b.version)
              from staff_console.referral_bid b
              where b.candidate_id = m.candidate_id
            ), '[]'::jsonb)
          )
          order by m.made_at, m.candidate_id
        )
        from staff_console.referral_made m
        where m.referral_request_id = v_request.id
      ), '[]'::jsonb)
    );
end
$$;

------------------------------------------------------------------------------
-- Making a Referral (D-105 to D-107)
------------------------------------------------------------------------------

-- Refers a Vendor to a Referral Request's Bid Request. The Staff Console checks
-- eligibility with its pure rules (Marketplace active, the checklist current, the
-- current Referral Terms accepted, the expiry dates) and writes the introduction;
-- this records it all in one go, refusing what the database itself must hold:
--
-- * the Bid Request is Open and the request not withdrawn (D-102, D-106);
-- * a demo Vendor goes only to a demo Association, and a real one to a real one;
-- * the details are the Vendor record's current version, and the acceptance is
--   the Vendor's own and not corrected;
-- * the Vendor matches no Candidate already on the Bid Request (D-106), refused
--   without saying which;
-- * the Manager copied in is a current Manager of the Association.
--
-- p_check holds marketplaceActive, checklistCurrent, licenceExpiresOn,
-- insuranceExpiresOn, termsId, acceptanceId and warnings. p_introduction holds
-- the e-mail's subject and body, the Manager's address and whether a demo keeps
-- it unsent. Returns the Candidate's id and, unless kept unsent, the message's.
create function staff_console.make_referral(
  p_staff_id uuid,
  p_now timestamptz,
  p_referral_request_id uuid,
  p_vendor_id uuid,
  p_vendor_details_id bigint,
  p_check jsonb,
  p_introduction jsonb
) returns table (candidate_id uuid, message_id uuid)
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text := staff_console.acting_staff_name(p_staff_id);
  v_request staff_console.referral_request;
  v_vendor mercurius.vendor;
  v_details mercurius.vendor_details;
  v_acceptance mercurius.referral_terms_acceptance;
  v_manager_email text := lower(btrim(coalesce(p_introduction ->> 'managerEmail', '')));
  v_withheld boolean := coalesce((p_introduction ->> 'withheld')::boolean, false);
  v_today date := mercurius.today(p_now);
  v_candidate_id uuid := gen_random_uuid();
  v_message_id uuid;
begin
  select * into v_request from staff_console.referral_request v where v.id = p_referral_request_id;
  if v_request.id is null then
    raise exception 'There is no such Referral Request' using errcode = 'no_data_found';
  end if;
  -- One Referral at a time per Bid Request, so a duplicate is judged against every Candidate.
  perform pg_advisory_xact_lock(hashtext('mercurius-hoa candidates ' || v_request.bid_request_id::text));
  select * into v_request from staff_console.referral_request v where v.id = p_referral_request_id;

  if public.association_read_only(v_request.association_id) then
    raise exception 'This Association has left Mercurius HOA, so its records are read-only.' using errcode = 'check_violation';
  end if;
  if v_request.withdrawn_at is not null then
    raise exception 'The Manager withdrew this Referral Request, so no new Vendors can be referred' using errcode = 'check_violation';
  end if;
  if v_request.state <> 'open' then
    raise exception 'Vendors can be referred only while the Bid Request is Open' using errcode = 'check_violation';
  end if;

  select * into v_vendor from mercurius.vendor v where v.id = p_vendor_id;
  if v_vendor.id is null then
    raise exception 'There is no such Vendor' using errcode = 'no_data_found';
  end if;
  if v_vendor.demo <> v_request.demo then
    raise exception 'A demo Vendor is referred only on a demo Association, and a real Vendor only on a real one'
      using errcode = 'check_violation';
  end if;
  select * into v_details from mercurius.vendor_details d where d.vendor_id = v_vendor.id order by d.id desc limit 1;
  if v_details.id is distinct from p_vendor_details_id then
    raise exception 'The Vendor''s details have just changed. Reload the page and try again' using errcode = 'check_violation';
  end if;
  select * into v_acceptance from mercurius.referral_terms_acceptance a
  where a.id = (p_check ->> 'acceptanceId')::uuid
    and a.vendor_id = v_vendor.id
    and a.terms_id = (p_check ->> 'termsId')::uuid
    and not exists (select 1 from mercurius.referral_terms_acceptance c where c.corrects_id = a.id);
  if v_acceptance.id is null then
    raise exception 'The Vendor hasn''t accepted the current Referral Terms' using errcode = 'check_violation';
  end if;

  -- D-106: the first source wins, and the refusal names no Candidate.
  if exists (
    select 1 from public.candidate c
    where c.bid_request_id = v_request.bid_request_id
      and c.match_keys && public.vendor_match_keys(v_details.business_name, v_details.email, v_details.phone)
  ) then
    raise exception 'This Vendor is already a Candidate on this Bid Request' using errcode = 'unique_violation';
  end if;

  if not exists (
    select 1 from public.current_manager_role r
    join people."user" u on u.id = r.person_id
    where r.association_id = v_request.association_id and u.email = v_manager_email
  ) then
    raise exception 'The introduction must copy a current Manager of the Association' using errcode = 'check_violation';
  end if;

  insert into public.candidate (
    id, association_id, bid_request_id, created_at, source, business_name, contact_name, email, phone
  )
  values (
    v_candidate_id, v_request.association_id, v_request.bid_request_id, p_now, 'referral',
    v_details.business_name, v_details.contact_name, v_details.email, v_details.phone
  );

  insert into public.referral (
    candidate_id, association_id, bid_request_id, referral_request_id, made_at, staff_id, staff_name,
    marketplace_id, website, services, approved_on
  )
  values (
    v_candidate_id, v_request.association_id, v_request.bid_request_id, v_request.id, p_now, p_staff_id, v_staff_name,
    v_vendor.marketplace_id, v_details.website, v_details.services, v_today
  );

  insert into mercurius.referral_check (
    candidate_id, association_id, referral_request_id, vendor_id, demo, vendor_details_id, checked_at, checked_on,
    staff_id, staff_name, marketplace_active, checklist_current, licence_expires_on, insurance_expires_on,
    terms_id, acceptance_id, warnings
  )
  values (
    v_candidate_id, v_request.association_id, v_request.id, v_vendor.id, v_vendor.demo, v_details.id, p_now, v_today,
    p_staff_id, v_staff_name, (p_check ->> 'marketplaceActive')::boolean, (p_check ->> 'checklistCurrent')::boolean,
    (p_check ->> 'licenceExpiresOn')::date, (p_check ->> 'insuranceExpiresOn')::date,
    v_acceptance.terms_id, v_acceptance.id,
    coalesce(array(select jsonb_array_elements_text(coalesce(p_check -> 'warnings', '[]'::jsonb))), '{}')
  );

  -- The introduction (D-107): to the Vendor, copying the Manager.
  insert into public.email_message (association_id, created_at, kind, recipients, subject, body, withheld)
  values (
    v_request.association_id, p_now, 'referral_introduction', array[v_details.email, v_manager_email],
    p_introduction ->> 'subject', p_introduction ->> 'body', case when v_withheld then 'demonstration' end
  )
  returning id into v_message_id;

  -- Mercurius activity (D-114): what the Manager can check. Never the check itself.
  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values (
    v_request.association_id, p_now, 'staff', p_staff_id, v_staff_name, 'referral.make',
    jsonb_build_object(
      'referralRequestId', v_request.id, 'bidRequestId', v_request.bid_request_id, 'title', v_request.title,
      'candidateId', v_candidate_id, 'businessName', v_details.business_name,
      'marketplaceId', v_vendor.marketplace_id, 'approvedOn', v_today,
      'introducedTo', v_details.email, 'managerCopied', v_manager_email
    )
  );

  perform mercurius.log(
    p_now, p_staff_id, v_staff_name, 'referral.check',
    jsonb_build_object(
      'candidateId', v_candidate_id, 'vendorId', v_vendor.id, 'marketplaceId', v_vendor.marketplace_id,
      'associationId', v_request.association_id, 'referralRequestId', v_request.id,
      'vendorDetailsId', v_details.id, 'termsId', v_acceptance.terms_id, 'acceptanceId', v_acceptance.id,
      'licenceExpiresOn', p_check ->> 'licenceExpiresOn', 'insuranceExpiresOn', p_check ->> 'insuranceExpiresOn',
      'warnings', coalesce(p_check -> 'warnings', '[]'::jsonb)
    )
  );

  return query select v_candidate_id, case when v_withheld then null else v_message_id end;
end
$$;

revoke all on function staff_console.make_referral(uuid, timestamptz, uuid, uuid, bigint, jsonb, jsonb) from public;
grant execute on function staff_console.make_referral(uuid, timestamptz, uuid, uuid, bigint, jsonb, jsonb) to hoa_staff;

-- No Marketplace Vendor fits is an answer to a request no Referral has answered:
-- a Referral replaces it (D-109), never the other way round.
create or replace function staff_console.answer_no_fit(
  p_staff_id uuid,
  p_now timestamptz,
  p_referral_request_id uuid,
  p_reason text
) returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text := staff_console.acting_staff_name(p_staff_id);
  v_request staff_console.referral_request;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  select * into v_request from staff_console.referral_request v where v.id = p_referral_request_id;
  if v_request.id is null then
    raise exception 'There is no such Referral Request' using errcode = 'no_data_found';
  end if;
  if public.association_read_only(v_request.association_id) then
    raise exception 'This Association has left Mercurius HOA, so its records are read-only.' using errcode = 'check_violation';
  end if;
  if v_request.withdrawn_at is not null then
    raise exception 'The Manager withdrew this Referral Request' using errcode = 'check_violation';
  end if;
  if v_request.state <> 'open' then
    raise exception 'The Bid Request is no longer Open' using errcode = 'check_violation';
  end if;
  if v_request.referrals > 0 then
    raise exception 'Vendors have already been referred to this Bid Request' using errcode = 'check_violation';
  end if;
  if v_request.no_fit_at is not null then
    raise exception 'This Referral Request is already answered' using errcode = 'unique_violation';
  end if;

  insert into public.referral_no_fit (referral_request_id, association_id, answered_at, staff_id, staff_name, reason)
  values (v_request.id, v_request.association_id, p_now, p_staff_id, v_staff_name, v_reason);

  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values (
    v_request.association_id, p_now, 'staff', p_staff_id, v_staff_name, 'referral_request.no_fit',
    jsonb_build_object(
      'referralRequestId', v_request.id, 'bidRequestId', v_request.bid_request_id, 'title', v_request.title,
      'reason', v_reason
    )
  );
end
$$;

-- Staff-sent messages are now Manager invitations and Referral introductions.
create or replace function staff_console.record_email_delivery(
  p_message_id uuid,
  p_attempted_at timestamptz,
  p_outcome text,
  p_detail text
) returns void
  language sql
  security definer
  set search_path = ''
as $$
  insert into public.email_delivery (message_id, association_id, attempted_at, outcome, detail)
  select m.id, m.association_id, p_attempted_at, p_outcome, p_detail
  from public.email_message m
  where m.id = p_message_id and m.kind in ('manager_invitation', 'referral_introduction')
$$;
