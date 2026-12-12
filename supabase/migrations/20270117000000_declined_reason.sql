-- A declined Candidate may carry the reason the Vendor gave (D-242).
--
-- * The reason is optional, never blank, and held only while the Candidate is
--   declined: changing the outcome away from declined clears it, and so does
--   recording a Bid, from the Workspace or the Staff Console.
-- * The Manager sets it with the outcome. It is shown after "Declined" in the Bid
--   Comparison and the Board Packet.
-- * Mercurius Staff never see it: staff_console.referral_made names its columns,
--   and gives a declined Referral's status alone, as for Not considered (D-196).

------------------------------------------------------------------------------
-- The reason, on the Candidate
------------------------------------------------------------------------------

alter table public.candidate
  add column declined_reason text check (btrim(declined_reason) <> ''),
  add constraint declined_reason_only_while_declined check (declined_reason is null or outcome = 'declined');

grant update (declined_reason) on public.candidate to hoa_app;

------------------------------------------------------------------------------
-- Recording a Bid from the Staff Console clears it
------------------------------------------------------------------------------

-- As before (20270105000000_referral_bids.sql), except that the Candidate's
-- declined reason goes when its outcome becomes Bid received.
create or replace function staff_console.record_bid(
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

  -- Bid received comes only from recording a Bid (D-043). A declined reason goes
  -- with declined (D-242).
  v_outcome_changes := v_candidate.outcome <> 'bid_received';
  if v_outcome_changes then
    update public.candidate set outcome = 'bid_received', declined_reason = null where id = p_candidate_id;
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
