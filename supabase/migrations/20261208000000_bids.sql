-- Recording a Bid on the one structured form, with its original file (D-043,
-- D-052, D-108, D-122, D-123), scope documents on a Bid Request (D-042), and the
-- rest of the file store: the records bucket refuses deletes.
--
-- * A Bid is the versions of one Candidate's Bid. Each version is a whole record
--   of the form, insert-only: a revised price, or a correction, is a new version
--   with its reason, and every version is kept (D-043, D-122).
-- * Late and possible duplicate are worked out when a page is read (D-131), from
--   the received date, the due date and the other versions, so neither is stored.
-- * Who entered each version is recorded on it (D-108). Mercurius Staff record
--   referred Candidates' Bids with the Referral side, which adds their channel.

------------------------------------------------------------------------------
-- The records bucket keeps every file (D-123)
------------------------------------------------------------------------------

-- The file store has no delete operation; this makes the bucket itself refuse
-- one, whoever asks. Storage's own guard lets its API delete, so a delete through
-- the API, or with that guard switched off, still reaches this. Moving a file out
-- of records, renaming it or overwriting it would lose it too, so those are refused
-- as well. Moving an upload out of quarantine into records is untouched.
create function public.refuse_records_removal() returns trigger
language plpgsql
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'Stored files are never deleted (D-123).' using errcode = '42501';
  elsif tg_op = 'DELETE' and old.bucket_id = 'records' then
    raise exception 'Files in the records bucket are never deleted (D-123).' using errcode = '42501';
  elsif tg_op = 'UPDATE' and old.bucket_id = 'records'
    and (new.bucket_id, new.name, new.version) is distinct from (old.bucket_id, old.name, old.version) then
    raise exception 'Files in the records bucket are never moved or replaced (D-123).' using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end
$$;

revoke all on function public.refuse_records_removal() from public;

-- Plain Postgres has no storage schema (ADR-0003), so this is skipped there.
do $$
begin
  if to_regclass('storage.objects') is not null then
    create trigger records_keep_every_file
      before update or delete on storage.objects
      for each row execute function public.refuse_records_removal();
    create trigger records_never_truncated
      before truncate on storage.objects
      for each statement execute function public.refuse_records_removal();
  end if;
end
$$;

------------------------------------------------------------------------------
-- Scope documents (D-042)
------------------------------------------------------------------------------

create table public.bid_request_document (
  id uuid primary key,
  association_id uuid not null,
  bid_request_id uuid not null,
  file_id uuid not null,
  title text not null check (btrim(title) <> ''),
  attached_at timestamptz not null,

  foreign key (association_id, bid_request_id) references public.bid_request (association_id, id),
  foreign key (association_id, file_id) references public.stored_file (association_id, id)
);

create index bid_request_document_by_request on public.bid_request_document (association_id, bid_request_id);

alter table public.bid_request_document enable row level security;

create policy bid_request_document_in_scope on public.bid_request_document
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.bid_request_document to hoa_app;

------------------------------------------------------------------------------
-- Bid versions (D-052)
------------------------------------------------------------------------------

-- How the Bid reached the Association. A referred Candidate's Bid recorded by
-- Mercurius Staff comes with the Referral side.
create type public.bid_channel as enum ('email', 'paper', 'other');
-- What the amount is for. Only per year and per month have an annual equivalent.
create type public.price_basis as enum ('per_year', 'per_month', 'one_time', 'unit_rates');
-- Whether the Board may cancel on 30 days' notice, as the Bid says.
create type public.bid_statement as enum ('yes', 'no', 'not_stated');
create type public.general_liability_cover as enum ('on_file', 'not_provided');
create type public.workers_comp_cover as enum ('on_file', 'exemption_on_file', 'not_provided');

-- A Candidate has a Candidate.id unique to its Bid Request, so a version's
-- Scope Line marks can be checked against the same Bid Request below.
alter table public.candidate add constraint candidate_on_request unique (association_id, bid_request_id, id);

create table public.bid_version (
  id uuid primary key,
  association_id uuid not null,
  bid_request_id uuid not null,
  candidate_id uuid not null,
  -- 1 for the first Bid; each revised price or correction is the next.
  version smallint not null check (version > 0),
  -- Why there is a new version. The first has none.
  reason text check (btrim(reason) <> ''),
  constraint later_version_has_reason check ((version = 1) = (reason is null)),
  recorded_at timestamptz not null,
  -- Who entered it (D-108), named as in the audit log.
  entered_by_kind text not null check (entered_by_kind in ('staff', 'manager')),
  entered_by_id uuid not null,
  entered_by_name text not null check (btrim(entered_by_name) <> ''),

  -- The original file, as the Vendor sent it.
  file_id uuid not null,
  -- A date on the Association's calendar (D-069). Late is worked out from it.
  received_on date not null,
  channel public.bid_channel not null,

  -- Null only for a Bid of unit rates alone, which names no total.
  amount_cents bigint check (amount_cents > 0),
  price_basis public.price_basis not null,
  constraint amount_named check (amount_cents is not null or price_basis = 'unit_rates'),
  term_months smallint check (term_months between 1 and 600),
  start_on date,
  thirty_day_cancellation public.bid_statement not null,
  general_liability public.general_liability_cover not null,
  general_liability_expires_on date,
  constraint general_liability_expiry_on_file
    check (general_liability_expires_on is null or general_liability = 'on_file'),
  workers_comp public.workers_comp_cover not null,
  workers_comp_expires_on date,
  constraint workers_comp_expiry_on_file
    check (workers_comp_expires_on is null or workers_comp <> 'not_provided'),

  -- In the Vendor's words, or the Manager's.
  price_terms text check (btrim(price_terms) <> ''),
  beyond_scope text check (btrim(beyond_scope) <> ''),
  other_exclusions text check (btrim(other_exclusions) <> ''),
  -- As the Vendor states them; the app never verifies a licence.
  licences_stated text check (btrim(licences_stated) <> ''),
  manager_note text check (btrim(manager_note) <> ''),

  foreign key (association_id, bid_request_id, candidate_id)
    references public.candidate (association_id, bid_request_id, id),
  foreign key (association_id, file_id) references public.stored_file (association_id, id),
  unique (candidate_id, version),
  unique (association_id, id),
  unique (association_id, bid_request_id, id)
);

create index bid_version_by_request on public.bid_version (association_id, bid_request_id);

alter table public.bid_version enable row level security;

create policy bid_version_in_scope on public.bid_version
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

-- Insert-only (D-122).
grant select, insert on public.bid_version to hoa_app;

------------------------------------------------------------------------------
-- Each Scope Line marked (D-052)
------------------------------------------------------------------------------

-- Not stated is the default and is never treated as excluded. A line added after
-- a version was recorded has no mark on it, which reads as not stated.
create type public.scope_line_mark as enum ('included', 'excluded', 'extra_cost', 'not_stated');

-- The Bid Request a Scope Line is on, for the check below.
alter table public.scope_line add constraint scope_line_on_request unique (association_id, bid_request_id, id);

create table public.bid_scope_line_mark (
  association_id uuid not null,
  bid_request_id uuid not null,
  bid_version_id uuid not null,
  scope_line_id uuid not null,
  mark public.scope_line_mark not null,
  -- Included may carry a short note; extra cost must give its amount or rate.
  note text check (btrim(note) <> ''),
  constraint extra_cost_priced check (mark <> 'extra_cost' or note is not null),
  constraint note_with_included_or_extra check (note is null or mark in ('included', 'extra_cost')),

  primary key (bid_version_id, scope_line_id),
  -- The version and the line are on the same Bid Request.
  foreign key (association_id, bid_request_id, bid_version_id)
    references public.bid_version (association_id, bid_request_id, id),
  foreign key (association_id, bid_request_id, scope_line_id)
    references public.scope_line (association_id, bid_request_id, id)
);

alter table public.bid_scope_line_mark enable row level security;

create policy bid_scope_line_mark_in_scope on public.bid_scope_line_mark
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.bid_scope_line_mark to hoa_app;

------------------------------------------------------------------------------
-- As in the foundation: nothing here grants DELETE or TRUNCATE, and the API
-- roles hold nothing on these tables.
------------------------------------------------------------------------------

revoke delete, truncate on public.bid_request_document, public.bid_version, public.bid_scope_line_mark from hoa_app;
revoke all on public.bid_request_document, public.bid_version, public.bid_scope_line_mark
  from anon, authenticated, service_role;
