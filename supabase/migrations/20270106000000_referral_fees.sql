-- The Referral Fee ledger (D-029, D-032, D-033, D-112, D-113, D-152, D-190; L-10).
--
-- * When a referred Selection becomes Contracted, a Referral Fee entry opens,
--   owed. The Contract is attached in the Workspace, whose role can't touch the
--   mercurius schema, so a trigger on public.contract_version opens it, as the
--   database owner, in the same transaction.
-- * The entry holds the facts the fee is worked out from: the rate in the
--   Referral Terms version the Vendor had accepted when the Referral was made
--   (D-112), and the Contract's first-year value. The amount is the rate times
--   the value, worked out by the app's one fee module (referrals/fee.ts) and
--   never stored, so there is no second calculation to disagree with it.
-- * The value is recalculated while the entry is owed: a correction of the
--   Contract's first-year value records the new one. Once invoiced, paid or
--   Written off, the value stays as it was. A renewal (D-049) is a new term, not
--   a correction, so neither it nor a correction after it touches the fee.
-- * No entry for a Selection whose Candidate no Referral made: one the Manager
--   added, or the Incumbent, which covers a re-bid the Incumbent wins (D-029). An
--   undone Selection never gets a Contract, so it never gets an entry.
-- * Mercurius Staff move an entry from owed to invoiced (date, reference) and on
--   to paid (date), or Write it off (reason) before it is paid. Each move is an
--   insert-only row; each status is reached at most once. Every change is in
--   mercurius.audit_log, never the Association's Mercurius activity (D-114).
-- * Demo entries come from demo Associations (D-152). They are flagged, left out
--   of the ledger's totals and export by the app, and never moved by staff.
-- * The Workspace role can't read any of it: the Manager sees only that a fee
--   exists, from the Referral it already reads (D-030, D-113; L-10).

------------------------------------------------------------------------------
-- Entries
------------------------------------------------------------------------------

create table mercurius.referral_fee (
  id uuid primary key,
  -- The referred Candidate the Board selected: at most one fee per Referral.
  candidate_id uuid not null unique references public.referral (candidate_id),
  -- The Contract it was signed in: at most one fee per Contract.
  contract_id uuid not null unique references public.contract (id),
  association_id uuid not null,
  bid_request_id uuid not null,
  vendor_id uuid not null,
  demo boolean not null,
  -- The version the Vendor had accepted when the Referral was made: the rate is its (D-112).
  terms_id uuid not null,
  -- As they stood when it opened, for the ledger and its export.
  association_name text not null check (btrim(association_name) <> ''),
  bid_request_title text not null check (btrim(bid_request_title) <> ''),
  business_name text not null check (btrim(business_name) <> ''),
  marketplace_id text not null check (btrim(marketplace_id) <> ''),
  opened_at timestamptz not null,

  foreign key (vendor_id, demo) references mercurius.vendor (id, demo),
  foreign key (terms_id, demo) references mercurius.referral_terms (id, demo)
);

create index referral_fee_by_opened on mercurius.referral_fee (opened_at desc, id);
create index referral_fee_by_association on mercurius.referral_fee (association_id, opened_at desc);

-- The first-year value the fee is worked out from: one row when it opens, and one
-- for each correction while it is owed. The latest is the one that counts.
create table mercurius.referral_fee_value (
  id bigint generated always as identity primary key,
  fee_id uuid not null references mercurius.referral_fee (id),
  first_year_value_cents bigint not null check (first_year_value_cents > 0),
  -- The Contract version it was taken from: 1 when it opened, a correction's after.
  contract_version integer not null check (contract_version > 0),
  recorded_at timestamptz not null,
  -- The Manager who attached or corrected the Contract.
  recorded_by_id uuid not null,
  recorded_by_name text not null check (btrim(recorded_by_name) <> ''),

  unique (fee_id, contract_version)
);

-- Each move staff make: invoiced, paid or Written off, each at most once.
create table mercurius.referral_fee_status (
  id bigint generated always as identity primary key,
  fee_id uuid not null references mercurius.referral_fee (id),
  status text not null check (status in ('invoiced', 'paid', 'written_off')),
  -- Invoiced: the invoice's date, on Mercurius's calendar, and its reference.
  invoiced_on date,
  invoice_reference text check (invoice_reference is null or btrim(invoice_reference) <> ''),
  -- Paid: the day the payment arrived.
  paid_on date,
  -- Written off: why.
  reason text check (reason is null or btrim(reason) <> ''),
  recorded_at timestamptz not null,
  staff_id uuid not null,
  staff_name text not null check (btrim(staff_name) <> ''),

  unique (fee_id, status),
  check (
    case status
      when 'invoiced' then invoiced_on is not null and invoice_reference is not null and paid_on is null and reason is null
      when 'paid' then paid_on is not null and invoiced_on is null and invoice_reference is null and reason is null
      when 'written_off' then reason is not null and invoiced_on is null and invoice_reference is null and paid_on is null
    end
  )
);

-- Each entry as it stands: its rate, the value that counts, its status and the
-- details of each move. The amount is worked out by the app (referrals/fee.ts).
create view mercurius.referral_fee_entry as
select
  f.id,
  f.candidate_id,
  f.contract_id,
  f.association_id,
  f.bid_request_id,
  f.vendor_id,
  f.demo,
  f.association_name,
  f.bid_request_title,
  f.business_name,
  f.marketplace_id,
  f.opened_at,
  f.terms_id,
  t.label as terms_label,
  t.rate_basis_points,
  v.first_year_value_cents,
  v.contract_version as value_contract_version,
  (select count(*) from mercurius.referral_fee_value r where r.fee_id = f.id)::integer as values_recorded,
  case
    when w.fee_id is not null then 'written_off'
    when p.fee_id is not null then 'paid'
    when i.fee_id is not null then 'invoiced'
    else 'owed'
  end as status,
  i.invoiced_on,
  i.invoice_reference,
  p.paid_on,
  w.reason as write_off_reason,
  w.recorded_at as written_off_at
from mercurius.referral_fee f
join mercurius.referral_terms t on t.id = f.terms_id
join lateral (
  select r.first_year_value_cents, r.contract_version
  from mercurius.referral_fee_value r
  where r.fee_id = f.id
  order by r.id desc
  limit 1
) v on true
left join mercurius.referral_fee_status i on i.fee_id = f.id and i.status = 'invoiced'
left join mercurius.referral_fee_status p on p.fee_id = f.id and p.status = 'paid'
left join mercurius.referral_fee_status w on w.fee_id = f.id and w.status = 'written_off';

create trigger referral_fee_insert_only before update or delete on mercurius.referral_fee
  for each row execute function mercurius.refuse_change();
create trigger referral_fee_value_insert_only before update or delete on mercurius.referral_fee_value
  for each row execute function mercurius.refuse_change();
create trigger referral_fee_status_insert_only before update or delete on mercurius.referral_fee_status
  for each row execute function mercurius.refuse_change();
create trigger referral_fee_never_truncated before truncate on mercurius.referral_fee
  for each statement execute function mercurius.refuse_change();
create trigger referral_fee_value_never_truncated before truncate on mercurius.referral_fee_value
  for each statement execute function mercurius.refuse_change();
create trigger referral_fee_status_never_truncated before truncate on mercurius.referral_fee_status
  for each statement execute function mercurius.refuse_change();

------------------------------------------------------------------------------
-- Opening and recalculating an entry as the Contract is attached and corrected
------------------------------------------------------------------------------

-- One change at a time to an entry, so a correction and a move can't cross.
create function mercurius.lock_referral_fee(p_contract_id uuid) returns void
  language sql
  set search_path = ''
as $$
  select pg_advisory_xact_lock(hashtext('mercurius-hoa referral fee ' || p_contract_id::text))
$$;

revoke all on function mercurius.lock_referral_fee(uuid) from public;

create function mercurius.referral_fee_follows_contract() returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_selection_id uuid;
  v_referral public.referral;
  v_check mercurius.referral_check;
  v_fee mercurius.referral_fee;
  v_status text;
  v_value bigint;
  v_fee_id uuid;
begin
  select c.selection_id into v_selection_id from public.contract c where c.id = new.contract_id;
  if v_selection_id is null then
    -- Entered directly, not signed after a Selection: no Referral, no fee.
    return null;
  end if;
  select r.* into v_referral
  from public.selection s
  join public.referral r on r.candidate_id = s.candidate_id
  where s.id = v_selection_id;
  if v_referral.candidate_id is null then
    -- A Candidate the Manager added, or the Incumbent: no fee (D-029).
    return null;
  end if;

  -- A renewal is a new term, not a correction of the first year's value, and a
  -- correction after one corrects the renewal: neither touches the fee (D-113).
  if new.change = 'renewed' or exists (
    select 1 from public.contract_version v
    where v.contract_id = new.contract_id and v.change = 'renewed' and v.version < new.version
  ) then
    return null;
  end if;

  -- The value is required on a Contract from a Bid Request (D-173), and the fee is worked out from it.
  if new.first_year_value_cents is null then
    raise exception 'The first-year value is required for a Contract from a Bid Request' using errcode = 'check_violation';
  end if;

  perform mercurius.lock_referral_fee(new.contract_id);

  if new.change = 'entered' then
    select * into v_check from mercurius.referral_check k where k.candidate_id = v_referral.candidate_id;
    v_fee_id := gen_random_uuid();
    insert into mercurius.referral_fee (
      id, candidate_id, contract_id, association_id, bid_request_id, vendor_id, demo, terms_id,
      association_name, bid_request_title, business_name, marketplace_id, opened_at
    )
    select
      v_fee_id, v_referral.candidate_id, new.contract_id, v_referral.association_id, v_referral.bid_request_id,
      v_check.vendor_id, v_check.demo, v_check.terms_id,
      coalesce(a.display_name, a.legal_name), b.title, c.business_name, v_referral.marketplace_id, new.recorded_at
    from public.association a
    join public.bid_request b on b.id = v_referral.bid_request_id
    join public.candidate c on c.id = v_referral.candidate_id
    where a.id = v_referral.association_id;

    insert into mercurius.referral_fee_value (
      fee_id, first_year_value_cents, contract_version, recorded_at, recorded_by_id, recorded_by_name
    )
    values (v_fee_id, new.first_year_value_cents, new.version, new.recorded_at, new.recorded_by_id, new.recorded_by_name);

    perform mercurius.log(
      new.recorded_at, new.recorded_by_id, new.recorded_by_name, 'referral_fee.open',
      jsonb_build_object(
        'feeId', v_fee_id, 'by', 'manager', 'associationId', v_referral.association_id,
        'bidRequestId', v_referral.bid_request_id, 'contractId', new.contract_id,
        'candidateId', v_referral.candidate_id, 'vendorId', v_check.vendor_id,
        'marketplaceId', v_referral.marketplace_id, 'termsId', v_check.terms_id,
        'rateBasisPoints', (select t.rate_basis_points from mercurius.referral_terms t where t.id = v_check.terms_id),
        'firstYearValueCents', new.first_year_value_cents, 'demo', v_check.demo
      )
    );
    return null;
  end if;

  -- A correction: recalculated only while owed, and only if the value changed.
  select * into v_fee from mercurius.referral_fee f where f.contract_id = new.contract_id;
  if v_fee.id is null then
    return null;
  end if;
  select e.status, e.first_year_value_cents into v_status, v_value
  from mercurius.referral_fee_entry e where e.id = v_fee.id;
  if v_status <> 'owed' or v_value = new.first_year_value_cents then
    return null;
  end if;

  insert into mercurius.referral_fee_value (
    fee_id, first_year_value_cents, contract_version, recorded_at, recorded_by_id, recorded_by_name
  )
  values (v_fee.id, new.first_year_value_cents, new.version, new.recorded_at, new.recorded_by_id, new.recorded_by_name);

  perform mercurius.log(
    new.recorded_at, new.recorded_by_id, new.recorded_by_name, 'referral_fee.recalculate',
    jsonb_build_object(
      'feeId', v_fee.id, 'by', 'manager', 'contractId', new.contract_id, 'contractVersion', new.version,
      'firstYearValueCents', jsonb_build_object('from', v_value, 'to', new.first_year_value_cents),
      'demo', v_fee.demo
    )
  );
  return null;
end
$$;

revoke all on function mercurius.referral_fee_follows_contract() from public;

create trigger referral_fee_follows_contract
  after insert on public.contract_version
  for each row execute function mercurius.referral_fee_follows_contract();

------------------------------------------------------------------------------
-- Moving an entry (D-113): any Mercurius Staff account, each move logged
------------------------------------------------------------------------------

-- Moves an entry on: owed to invoiced or Written off, invoiced to paid or Written
-- off. p_detail holds invoicedOn and reference, paidOn, or reason. Dates are on
-- Mercurius's calendar and can't be in the future; an invoice is dated no earlier
-- than the day the fee opened, and a payment no earlier than the invoice. The
-- Staff Console checks the same with its pure rules first (referrals/fee.ts).
create function staff_console.move_referral_fee(
  p_staff_id uuid,
  p_now timestamptz,
  p_fee_id uuid,
  p_status text,
  p_detail jsonb
) returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text := staff_console.acting_staff_name(p_staff_id);
  v_fee mercurius.referral_fee;
  v_entry mercurius.referral_fee_entry;
  v_today date := mercurius.today(p_now);
  v_invoiced_on date;
  v_reference text;
  v_paid_on date;
  v_reason text;
begin
  select * into v_fee from mercurius.referral_fee f where f.id = p_fee_id;
  if v_fee.id is null then
    raise exception 'There is no such Referral Fee entry' using errcode = 'no_data_found';
  end if;
  if v_fee.demo then
    raise exception 'Demo fee entries belong to the demo, so they aren''t moved in the Staff Console'
      using errcode = 'check_violation';
  end if;
  perform mercurius.lock_referral_fee(v_fee.contract_id);
  select * into v_entry from mercurius.referral_fee_entry e where e.id = v_fee.id;

  if p_status = 'invoiced' then
    if v_entry.status <> 'owed' then
      raise exception 'Only an owed fee can be invoiced' using errcode = 'check_violation';
    end if;
    v_invoiced_on := (p_detail ->> 'invoicedOn')::date;
    v_reference := nullif(btrim(coalesce(p_detail ->> 'reference', '')), '');
    if v_invoiced_on is null or v_reference is null then
      raise exception 'An invoice needs its date and reference' using errcode = 'check_violation';
    end if;
    if v_invoiced_on > v_today then
      raise exception 'The invoice date can''t be in the future' using errcode = 'check_violation';
    end if;
    if v_invoiced_on < mercurius.today(v_fee.opened_at) then
      raise exception 'The invoice date can''t be before the fee was owed' using errcode = 'check_violation';
    end if;
  elsif p_status = 'paid' then
    if v_entry.status <> 'invoiced' then
      raise exception 'Only an invoiced fee can be marked paid' using errcode = 'check_violation';
    end if;
    v_paid_on := (p_detail ->> 'paidOn')::date;
    if v_paid_on is null then
      raise exception 'A payment needs the day it arrived' using errcode = 'check_violation';
    end if;
    if v_paid_on > v_today then
      raise exception 'The payment date can''t be in the future' using errcode = 'check_violation';
    end if;
    if v_paid_on < v_entry.invoiced_on then
      raise exception 'The payment date can''t be before the invoice date' using errcode = 'check_violation';
    end if;
  elsif p_status = 'written_off' then
    if v_entry.status not in ('owed', 'invoiced') then
      raise exception 'Only an owed or invoiced fee can be Written off' using errcode = 'check_violation';
    end if;
    v_reason := nullif(btrim(coalesce(p_detail ->> 'reason', '')), '');
    if v_reason is null then
      raise exception 'Say why the fee is being Written off' using errcode = 'check_violation';
    end if;
  else
    raise exception 'A fee moves to invoiced, paid or Written off' using errcode = 'check_violation';
  end if;

  insert into mercurius.referral_fee_status (
    fee_id, status, invoiced_on, invoice_reference, paid_on, reason, recorded_at, staff_id, staff_name
  )
  values (v_fee.id, p_status, v_invoiced_on, v_reference, v_paid_on, v_reason, p_now, p_staff_id, v_staff_name);

  perform mercurius.log(
    p_now, p_staff_id, v_staff_name,
    case p_status when 'invoiced' then 'referral_fee.invoice' when 'paid' then 'referral_fee.pay' else 'referral_fee.write_off' end,
    jsonb_strip_nulls(jsonb_build_object(
      'feeId', v_fee.id, 'from', v_entry.status, 'to', p_status, 'invoicedOn', v_invoiced_on,
      'reference', v_reference, 'paidOn', v_paid_on, 'reason', v_reason
    ))
  );
end
$$;

revoke all on function staff_console.move_referral_fee(uuid, timestamptz, uuid, text, jsonb) from public;
grant execute on function staff_console.move_referral_fee(uuid, timestamptz, uuid, text, jsonb) to hoa_staff;

------------------------------------------------------------------------------
-- Only the Staff Console reads the ledger, and no role writes it directly
------------------------------------------------------------------------------

revoke all on mercurius.referral_fee, mercurius.referral_fee_value, mercurius.referral_fee_status,
  mercurius.referral_fee_entry
  from hoa_app, hoa_staff, hoa_staff_auth, hoa_people_auth, anon, authenticated, service_role, public;
revoke all on all sequences in schema mercurius
  from hoa_app, hoa_staff, hoa_staff_auth, hoa_people_auth, anon, authenticated, service_role, public;
grant select on mercurius.referral_fee, mercurius.referral_fee_value, mercurius.referral_fee_status,
  mercurius.referral_fee_entry to hoa_staff;
