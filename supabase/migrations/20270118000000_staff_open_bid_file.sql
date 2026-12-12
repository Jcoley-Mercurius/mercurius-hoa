-- Mercurius Staff open the original file of their own Referral's Bid (D-244;
-- ADR-0001). Refines D-200.
--
-- * Any version of a Bid on a Candidate a Referral made, and no other Candidate's:
--   the function finds the version only through staff_console.referral_bid, which
--   holds nothing but Referrals' Bids.
-- * For as long as staff see the version, which is also after the Bid Request is
--   Contracted or Cancelled and after the Referral Request is withdrawn (D-103).
-- * Each opening is logged as Mercurius activity, as opening a shared scope
--   document is (D-186).
-- * Still never the Manager's notes on the Bid (D-053).

-- Opens the file of one version of a referred Candidate's Bid: where it is kept,
-- for the Staff Console to serve it. Logs it.
create function staff_console.open_referral_bid_file(
  p_staff_id uuid,
  p_now timestamptz,
  p_bid_version_id uuid
) returns table (
  file_id uuid,
  association_id uuid,
  storage_key text,
  content_type text,
  size_bytes bigint,
  sha256 text,
  stored_at timestamptz,
  file_name text
)
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text := staff_console.acting_staff_name(p_staff_id);
  v_bid staff_console.referral_bid;
  v_referral public.referral;
  v_request staff_console.referral_request;
  v_business_name text;
  v_file public.stored_file;
begin
  select * into v_bid from staff_console.referral_bid b where b.id = p_bid_version_id;
  if v_bid.id is null then
    raise exception 'There is no such Bid from a Referral' using errcode = 'no_data_found';
  end if;
  select * into v_referral from public.referral r where r.candidate_id = v_bid.candidate_id;
  select * into v_request from staff_console.referral_request v where v.id = v_referral.referral_request_id;
  select c.business_name into v_business_name from public.candidate c where c.id = v_bid.candidate_id;
  select f.* into v_file
  from public.bid_version v
  join public.stored_file f on f.id = v.file_id
  where v.id = p_bid_version_id;

  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values (
    v_referral.association_id, p_now, 'staff', p_staff_id, v_staff_name, 'bid_request.open_bid_file',
    jsonb_build_object(
      'referralRequestId', v_referral.referral_request_id, 'bidRequestId', v_referral.bid_request_id,
      'title', v_request.title, 'candidateId', v_bid.candidate_id, 'businessName', v_business_name,
      'bidVersionId', v_bid.id, 'version', v_bid.version, 'fileId', v_file.id
    )
  );

  return query select v_file.id, v_file.association_id, v_file.storage_key, v_file.content_type,
    v_file.size_bytes, v_file.sha256, v_file.stored_at, v_file.file_name;
end
$$;

revoke all on function staff_console.open_referral_bid_file(uuid, timestamptz, uuid) from public;
grant execute on function staff_console.open_referral_bid_file(uuid, timestamptz, uuid) to hoa_staff;
