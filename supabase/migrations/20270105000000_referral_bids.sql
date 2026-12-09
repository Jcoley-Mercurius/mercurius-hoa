-- Mercurius Staff record a Bid from a Referral (D-017, D-052, D-108, D-114, D-121;
-- ADR-0001).
--
-- * Staff record a referred Candidate's Bid on the same D-052 form as the Manager,
--   through staff_console.record_bid. Each version records who entered it, so a
--   version staff entered names the staff member (D-108).
-- * Only a Candidate a Referral made, only while the Bid Request is Open and the
--   Referral Request not withdrawn: staff record nothing after close (D-108), and
--   once withdrawn they no longer see the Bid Request's current Scope Lines
--   (D-184), so the Manager records the Bid.
-- * Recording one is logged as Mercurius activity (D-114). The Staff Console role
--   still reads no Candidate's Bid directly: it sees its own Referrals' Bids only
--   through open_referral_request, which logs the view (D-121).
-- * Staff now see their own Referrals' Bid versions whole (D-103): every D-052
--   field and each Scope Line's mark, who entered it and why there is a new
--   version. Never the Manager's notes on the Bid (D-053).

------------------------------------------------------------------------------
-- What staff see, widened (D-103)
------------------------------------------------------------------------------

-- The Association's time zone, for the date received (D-069), added at the end.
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
  (select count(*) from public.referral m where m.referral_request_id = r.id)::integer as referrals,
  a.time_zone
from public.referral_request r
join public.bid_request b on b.id = r.bid_request_id
join public.association a on a.id = r.association_id
left join public.referral_request_withdrawal w on w.referral_request_id = r.id
left join public.referral_no_fit n on n.referral_request_id = r.id;

-- Each current Scope Line now carries its id, so a Bid can mark it. The lines as
-- they stood when the request was withdrawn have none: no Bid is recorded on them.
create or replace view staff_console.referral_request_scope_line as
select r.id as referral_request_id, l.position::integer as position, l.description, l.id as scope_line_id
from public.referral_request r
join public.bid_request b on b.id = r.bid_request_id
join public.scope_line l on l.bid_request_id = r.bid_request_id and l.position is not null
where b.state not in ('contracted', 'cancelled')
  and not exists (select 1 from public.referral_request_withdrawal w where w.referral_request_id = r.id)
union all
select r.id, s.position::integer, s.description, null::uuid
from public.referral_request r
join public.bid_request b on b.id = r.bid_request_id
join public.referral_request_withdrawal w on w.referral_request_id = r.id
cross join lateral unnest(w.shared_scope_lines) with ordinality as s (description, position)
where b.state not in ('contracted', 'cancelled');

-- Each referred Candidate's own Bid versions, whole, oldest first. Never the
-- Manager's notes on the Bid (D-053).
create or replace view staff_console.referral_bid as
select
  r.candidate_id,
  v.version::integer as version,
  v.received_on,
  v.amount_cents,
  v.price_basis::text as price_basis,
  v.recorded_at,
  v.id,
  v.reason,
  v.entered_by_kind,
  v.entered_by_name,
  v.channel::text as channel,
  v.term_months::integer as term_months,
  v.start_on,
  v.thirty_day_cancellation::text as thirty_day_cancellation,
  v.general_liability::text as general_liability,
  v.general_liability_expires_on,
  v.workers_comp::text as workers_comp,
  v.workers_comp_expires_on,
  v.price_terms,
  v.beyond_scope,
  v.other_exclusions,
  v.licences_stated
from public.referral r
join public.bid_version v on v.candidate_id = r.candidate_id;

-- How each of those versions marks the Scope Lines (D-052).
create view staff_console.referral_bid_mark as
select m.bid_version_id, m.scope_line_id, m.mark::text as mark, m.note
from public.referral r
join public.bid_version v on v.candidate_id = r.candidate_id
join public.bid_scope_line_mark m on m.bid_version_id = v.id;

revoke all on staff_console.referral_request, staff_console.referral_request_scope_line, staff_console.referral_bid,
  staff_console.referral_bid_mark
  from public, anon, authenticated, service_role, hoa_staff, hoa_app;

-- As before, and the current Scope Lines with their ids, and each Bid version with
-- its marks. Still the one way staff read a Referral's Bids, and it logs the view.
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
      'bid_scope_lines', coalesce((
        select jsonb_agg(
          jsonb_build_object('id', l.scope_line_id, 'position', l.position, 'description', l.description)
          order by l.position
        )
        from staff_console.referral_request_scope_line l
        where l.referral_request_id = v_request.id and l.scope_line_id is not null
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
              select jsonb_agg(
                (to_jsonb(b) - 'candidate_id') || jsonb_build_object(
                  'marks', coalesce((
                    select jsonb_agg(to_jsonb(k) - 'bid_version_id' order by k.scope_line_id)
                    from staff_console.referral_bid_mark k
                    where k.bid_version_id = b.id
                  ), '[]'::jsonb)
                )
                order by b.version
              )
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
-- Recording a Bid from a Referral (D-052, D-108)
------------------------------------------------------------------------------

-- Records the next version of a referred Candidate's Bid. The Staff Console
-- checks the form with the same pure rules as the Workspace, and keeps the file
-- after checking its type and size; this records it all in one go, refusing what
-- the database itself must hold:
--
-- * the Candidate came from a Referral, its Bid Request is Open and its Referral
--   Request not withdrawn, and the Association hasn't left (D-108);
-- * p_version is the next version, so two people recording at once can't both
--   take it, and a later version gives its reason;
-- * the date received is no later than today on the Association's calendar;
-- * every Scope Line marked is a current line of the Bid Request, and every
--   current line is marked (not stated when left out);
-- * the first version has a file; a later one without one keeps the last file.
--
-- p_file holds id, storageKey, contentType, sizeBytes, sha256 and fileName, or is
-- null. p_bid holds the D-052 fields as the bid_version columns name them, in
-- camelCase, and reason. p_marks is an array of {scopeLineId, mark, note}.
-- Returns the version's id.
create function staff_console.record_bid(
  p_staff_id uuid,
  p_now timestamptz,
  p_candidate_id uuid,
  p_version integer,
  p_file jsonb,
  p_bid jsonb,
  p_marks jsonb
) returns uuid
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text := staff_console.acting_staff_name(p_staff_id);
  v_referral public.referral;
  v_candidate public.candidate;
  v_request staff_console.referral_request;
  v_previous public.bid_version;
  v_version_id uuid := gen_random_uuid();
  v_file_id uuid;
  v_received_on date := (p_bid ->> 'receivedOn')::date;
  v_amount bigint := (p_bid ->> 'amountCents')::bigint;
  v_basis public.price_basis := (p_bid ->> 'priceBasis')::public.price_basis;
  v_reason text := nullif(btrim(coalesce(p_bid ->> 'reason', '')), '');
  v_unknown integer;
  v_outcome_changes boolean;
begin
  select * into v_referral from public.referral r where r.candidate_id = p_candidate_id;
  if v_referral.candidate_id is null then
    raise exception 'There is no such Referral' using errcode = 'no_data_found';
  end if;
  select * into v_request from staff_console.referral_request v where v.id = v_referral.referral_request_id;
  perform staff_console.refuse_if_left(v_referral.association_id);
  if v_request.withdrawn_at is not null then
    raise exception 'The Manager withdrew this Referral Request, so the Manager records its Bids now'
      using errcode = 'check_violation';
  end if;
  if v_request.state <> 'open' then
    raise exception 'Mercurius Staff record Bids only while the Bid Request is Open. The Manager records any correction'
      using errcode = 'check_violation';
  end if;

  select * into v_candidate from public.candidate c where c.id = p_candidate_id;
  select * into v_previous from public.bid_version v where v.candidate_id = p_candidate_id order by v.version desc limit 1;
  if p_version is distinct from coalesce(v_previous.version, 0) + 1 then
    raise exception 'Someone has just recorded a version of this Bid. Reload the page and try again'
      using errcode = 'unique_violation';
  end if;
  if p_version > 1 and v_reason is null then
    raise exception 'Give the reason for version % of this Bid', p_version using errcode = 'check_violation';
  end if;
  if v_received_on > (p_now at time zone v_request.time_zone)::date then
    raise exception 'The date received can''t be after today' using errcode = 'check_violation';
  end if;

  select count(*) into v_unknown
  from jsonb_array_elements(coalesce(p_marks, '[]'::jsonb)) m
  where not exists (
    select 1 from public.scope_line l
    where l.id = (m ->> 'scopeLineId')::uuid and l.bid_request_id = v_referral.bid_request_id and l.position is not null
  );
  if v_unknown > 0 then
    raise exception 'A Scope Line marked on this Bid is not on the Bid Request. Reload the page'
      using errcode = 'check_violation';
  end if;

  if p_file is not null then
    v_file_id := (p_file ->> 'id')::uuid;
    insert into public.stored_file (id, association_id, storage_key, content_type, size_bytes, sha256, stored_at, file_name)
    values (
      v_file_id, v_referral.association_id, p_file ->> 'storageKey', p_file ->> 'contentType',
      (p_file ->> 'sizeBytes')::bigint, p_file ->> 'sha256', p_now, p_file ->> 'fileName'
    );
  elsif v_previous.id is not null then
    v_file_id := v_previous.file_id;
  else
    raise exception 'Attach the original file of the Bid' using errcode = 'check_violation';
  end if;

  insert into public.bid_version (
    id, association_id, bid_request_id, candidate_id, version, reason, recorded_at,
    entered_by_kind, entered_by_id, entered_by_name, file_id, received_on, channel,
    amount_cents, price_basis, term_months, start_on, thirty_day_cancellation,
    general_liability, general_liability_expires_on, workers_comp, workers_comp_expires_on,
    price_terms, beyond_scope, other_exclusions, licences_stated
  )
  values (
    v_version_id, v_referral.association_id, v_referral.bid_request_id, p_candidate_id, p_version,
    case when p_version > 1 then v_reason end, p_now,
    'staff', p_staff_id, v_staff_name, v_file_id, v_received_on, (p_bid ->> 'channel')::public.bid_channel,
    v_amount, v_basis, (p_bid ->> 'termMonths')::smallint, (p_bid ->> 'startOn')::date,
    (p_bid ->> 'thirtyDayCancellation')::public.bid_statement,
    (p_bid ->> 'generalLiability')::public.general_liability_cover, (p_bid ->> 'generalLiabilityExpiresOn')::date,
    (p_bid ->> 'workersComp')::public.workers_comp_cover, (p_bid ->> 'workersCompExpiresOn')::date,
    nullif(btrim(coalesce(p_bid ->> 'priceTerms', '')), ''), nullif(btrim(coalesce(p_bid ->> 'beyondScope', '')), ''),
    nullif(btrim(coalesce(p_bid ->> 'otherExclusions', '')), ''), nullif(btrim(coalesce(p_bid ->> 'licencesStated', '')), '')
  );

  -- Every current line, in order: as marked, or not stated.
  insert into public.bid_scope_line_mark (association_id, bid_request_id, bid_version_id, scope_line_id, mark, note)
  select
    v_referral.association_id, v_referral.bid_request_id, v_version_id, l.id,
    coalesce((m ->> 'mark')::public.scope_line_mark, 'not_stated'),
    nullif(btrim(coalesce(m ->> 'note', '')), '')
  from public.scope_line l
  left join lateral (
    select g from jsonb_array_elements(coalesce(p_marks, '[]'::jsonb)) g where (g ->> 'scopeLineId')::uuid = l.id limit 1
  ) given (m) on true
  where l.bid_request_id = v_referral.bid_request_id and l.position is not null;

  -- Bid received comes only from recording a Bid (D-043).
  v_outcome_changes := v_candidate.outcome <> 'bid_received';
  if v_outcome_changes then
    update public.candidate set outcome = 'bid_received' where id = p_candidate_id;
  end if;

  -- Mercurius activity (D-114), as the Workspace records the Manager's.
  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values (
    v_referral.association_id, p_now, 'staff', p_staff_id, v_staff_name, 'bid_request.record_bid',
    jsonb_strip_nulls(jsonb_build_object(
      'referralRequestId', v_referral.referral_request_id, 'bidRequestId', v_referral.bid_request_id,
      'title', v_request.title, 'candidateId', p_candidate_id, 'businessName', v_candidate.business_name,
      'bidVersionId', v_version_id, 'version', p_version, 'reason', case when p_version > 1 then v_reason end,
      'file', case
        when p_file is not null then jsonb_build_object(
          'fileId', v_file_id, 'contentType', p_file ->> 'contentType',
          'sizeBytes', (p_file ->> 'sizeBytes')::bigint, 'sha256', p_file ->> 'sha256')
        else jsonb_build_object('fileId', v_file_id, 'keptFromVersion', v_previous.version)
      end,
      'receivedOn', v_received_on, 'channel', p_bid ->> 'channel', 'amountCents', v_amount, 'priceBasis', v_basis,
      'annualEquivalentCents', case v_basis when 'per_year' then v_amount when 'per_month' then v_amount * 12 end,
      -- As they stood when it was recorded; both are worked out again when read (D-131).
      'late', v_received_on > (select b.bid_due_on from public.bid_request b where b.id = v_referral.bid_request_id),
      'possibleDuplicateOf', (
        select min(v.version) from public.bid_version v
        where v.candidate_id = p_candidate_id and v.version < p_version and v.received_on = v_received_on
      ),
      'outcome', case when v_outcome_changes then
        jsonb_build_object('from', v_candidate.outcome, 'to', 'bid_received') end
    ))
  );

  return v_version_id;
end
$$;

revoke all on function staff_console.record_bid(uuid, timestamptz, uuid, integer, jsonb, jsonb, jsonb) from public;
grant execute on function staff_console.record_bid(uuid, timestamptz, uuid, integer, jsonb, jsonb, jsonb) to hoa_staff;
