-- Closing bidding, reopening, correcting a Bid after close and cancelling, with
-- the Bid List prepared at close (D-042, D-044, D-046).
--
-- * A Bid Request is Open, Bidding closed or Cancelled. Selected and Contracted
--   come with the Selection and Contract.
-- * Close, reopen and cancel are each an insert-only event (D-122). Reopening is
--   a recorded action with a reason, never an undo: the close it follows stays.
-- * Each Bid List version is insert-only and lists the latest Bid version of
--   each Candidate on it. A Bid corrected after close makes a new version. The
--   Vendor, amount and date received are read from the Bid version, which is
--   itself never changed, so nothing is copied.
-- * Publishing a Bid List to the Owner Area comes with the Owner Area. Until
--   then the latest version reads as ready, not yet published.

------------------------------------------------------------------------------
-- The states after Open (D-042)
------------------------------------------------------------------------------

-- Not used in this migration, so the values can be added inside its transaction.
alter type public.bid_request_state add value 'bidding_closed';
alter type public.bid_request_state add value 'cancelled';

-- Only the close, reopen and cancel commands move a Bid Request between states.
grant update (state) on public.bid_request to hoa_app;

------------------------------------------------------------------------------
-- Close, reopen and cancel (D-044): insert-only events
------------------------------------------------------------------------------

create type public.bidding_event_kind as enum ('closed', 'reopened', 'cancelled');

create table public.bidding_event (
  id uuid primary key,
  association_id uuid not null,
  bid_request_id uuid not null,
  occurred_at timestamptz not null,
  -- Insertion order: keeps events at the same instant in the order they happened.
  sequence bigint generated always as identity,
  kind public.bidding_event_kind not null,
  -- The Manager who acted, named as in the audit log.
  actor_id uuid not null,
  actor_name text not null check (btrim(actor_name) <> ''),

  -- The close date, on the Association's calendar (D-069). A cancel that closes
  -- an Open Bid Request records it too; one after close has none.
  closed_on date,
  -- Typed, not a director login (D-010). Closing needs one.
  authorising_director text check (btrim(authorising_director) <> ''),
  -- Reopening and cancelling each need one.
  reason text check (btrim(reason) <> ''),

  constraint closed_has_date_and_director check (
    kind <> 'closed' or (closed_on is not null and authorising_director is not null and reason is null)
  ),
  constraint reopened_has_reason check (
    kind <> 'reopened' or (reason is not null and closed_on is null and authorising_director is null)
  ),
  constraint cancelled_has_reason check (kind <> 'cancelled' or (reason is not null and authorising_director is null)),

  foreign key (association_id, bid_request_id) references public.bid_request (association_id, id)
);

create index bidding_event_by_request on public.bidding_event (association_id, bid_request_id, occurred_at);

alter table public.bidding_event enable row level security;

create policy bidding_event_in_scope on public.bidding_event
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.bidding_event to hoa_app;

------------------------------------------------------------------------------
-- Bid List versions (D-046): insert-only
------------------------------------------------------------------------------

-- Why a version was prepared.
create type public.bid_list_cause as enum ('bidding_closed', 'cancelled', 'bid_corrected');

create table public.bid_list_version (
  id uuid primary key,
  association_id uuid not null,
  bid_request_id uuid not null,
  -- 1 for the first; each later close or correction is the next.
  version smallint not null check (version > 0),
  prepared_at timestamptz not null,
  -- The close of bidding whose Bids it lists. It leaves the Owner Area 12 months
  -- after this date (§ 720.303(4)(b)1.e).
  closed_on date not null,
  cause public.bid_list_cause not null,
  -- The Bid version a correction recorded; only with bid_corrected.
  bid_version_id uuid,
  constraint correction_names_its_bid check ((cause = 'bid_corrected') = (bid_version_id is not null)),

  foreign key (association_id, bid_request_id) references public.bid_request (association_id, id),
  foreign key (association_id, bid_request_id, bid_version_id)
    references public.bid_version (association_id, bid_request_id, id),
  unique (bid_request_id, version),
  unique (association_id, bid_request_id, id)
);

create table public.bid_list_entry (
  association_id uuid not null,
  bid_request_id uuid not null,
  bid_list_version_id uuid not null,
  -- Where it sits on the list, from 1: alphabetical by Vendor when prepared.
  position smallint not null check (position > 0),
  candidate_id uuid not null,
  -- The latest version of that Candidate's Bid when the list was prepared.
  bid_version_id uuid not null,

  primary key (bid_list_version_id, position),
  -- A Vendor is on a version once.
  unique (bid_list_version_id, candidate_id),
  -- The list, the Candidate and the Bid are on the same Bid Request.
  foreign key (association_id, bid_request_id, bid_list_version_id)
    references public.bid_list_version (association_id, bid_request_id, id),
  foreign key (association_id, bid_request_id, candidate_id)
    references public.candidate (association_id, bid_request_id, id),
  foreign key (association_id, bid_request_id, bid_version_id)
    references public.bid_version (association_id, bid_request_id, id)
);

alter table public.bid_list_version enable row level security;
alter table public.bid_list_entry enable row level security;

create policy bid_list_version_in_scope on public.bid_list_version
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

create policy bid_list_entry_in_scope on public.bid_list_entry
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

-- Insert-only (D-122).
grant select, insert on public.bid_list_version, public.bid_list_entry to hoa_app;

------------------------------------------------------------------------------
-- As in the foundation: nothing here grants DELETE or TRUNCATE, and the API
-- roles hold nothing on these tables.
------------------------------------------------------------------------------

revoke delete, truncate on public.bidding_event, public.bid_list_version, public.bid_list_entry from hoa_app;
revoke all on public.bidding_event, public.bid_list_version, public.bid_list_entry
  from anon, authenticated, service_role;
