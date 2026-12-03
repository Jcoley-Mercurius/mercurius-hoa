-- Bid Requests: opened by the Manager with ordered Scope Lines, gathering
-- Candidates (D-021, D-042, D-043, D-051, D-110, D-122).
--
-- * A Bid Request is Open from the moment it is opened. Later tickets add the
--   other states (Bidding closed, Selected, Contracted, Cancelled) and the
--   commands that move between them.
-- * Scope Lines keep their identity while the Manager edits them; one taken off
--   keeps its row with no position, since nothing is deleted.
-- * A Candidate is added by the Manager from their own contacts or as the
--   Incumbent; referred Candidates come with the Referral side. Its outcome and
--   any Not considered mark are recorded states, never deletions.

------------------------------------------------------------------------------
-- Bid Request (D-042, D-051)
------------------------------------------------------------------------------

create type public.bid_request_state as enum ('open');
-- The Manager's answer to "competitive Bids required?". The 10% figure is shown
-- beside it and never enforced (L-4).
create type public.competitive_bids_answer as enum ('yes', 'no', 'unsure');

create table public.bid_request (
  id uuid primary key,
  association_id uuid not null references public.association (id),
  created_at timestamptz not null,
  state public.bid_request_state not null default 'open',

  title text not null check (btrim(title) <> ''),
  -- The free-text scope description; the Scope Lines itemise it.
  scope text not null check (btrim(scope) <> ''),
  -- Dates on the Association's own calendar (D-069). The due date is advisory (D-043).
  bid_due_on date not null,
  desired_start_on date,
  incumbent_contract_ends_on date,
  competitive_bids_required public.competitive_bids_answer not null,

  unique (association_id, id)
);

create index bid_request_by_created on public.bid_request (association_id, created_at desc);

alter table public.bid_request enable row level security;

create policy bid_request_in_scope on public.bid_request
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.bid_request to hoa_app;
grant update (
  title, scope, bid_due_on, desired_start_on, incumbent_contract_ends_on, competitive_bids_required
) on public.bid_request to hoa_app;

------------------------------------------------------------------------------
-- Scope Lines (D-051): ordered, edited while Open
------------------------------------------------------------------------------

create table public.scope_line (
  id uuid primary key,
  association_id uuid not null,
  bid_request_id uuid not null,
  created_at timestamptz not null,
  -- Where it sits in the list, from 1; null once taken off.
  position smallint check (position > 0),
  description text not null check (btrim(description) <> ''),

  foreign key (association_id, bid_request_id) references public.bid_request (association_id, id),
  unique (association_id, id),
  -- Deferred, so lines can swap places within one transaction.
  constraint scope_line_position_taken_once unique (bid_request_id, position) deferrable initially deferred
);

alter table public.scope_line enable row level security;

create policy scope_line_in_scope on public.scope_line
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.scope_line to hoa_app;
grant update (position, description) on public.scope_line to hoa_app;

------------------------------------------------------------------------------
-- Candidates (D-021, D-043, D-110)
------------------------------------------------------------------------------

-- Where a Candidate came from (D-021). Referred Candidates come with the Referral side.
create type public.candidate_source as enum ('manager', 'incumbent');
create type public.candidate_outcome as enum ('awaiting', 'bid_received', 'declined', 'no_response');

create table public.candidate (
  id uuid primary key,
  association_id uuid not null,
  bid_request_id uuid not null,
  created_at timestamptz not null,
  -- Insertion order: keeps Candidates added at the same instant in the order added.
  sequence bigint generated always as identity,
  source public.candidate_source not null,

  business_name text not null check (btrim(business_name) <> ''),
  contact_name text check (btrim(contact_name) <> ''),
  email text check (btrim(email) <> ''),
  phone text check (btrim(phone) <> ''),

  outcome public.candidate_outcome not null default 'awaiting',
  -- Not considered (D-110): recorded with its reason, and kept.
  not_considered_at timestamptz,
  not_considered_reason text check (btrim(not_considered_reason) <> ''),
  constraint not_considered_has_reason check ((not_considered_at is null) = (not_considered_reason is null)),

  foreign key (association_id, bid_request_id) references public.bid_request (association_id, id),
  unique (association_id, id)
);

-- One Vendor is currently doing the work, so a Bid Request has at most one Incumbent.
create unique index candidate_one_incumbent on public.candidate (bid_request_id) where source = 'incumbent';
-- A Vendor is a Candidate once per Bid Request.
create unique index candidate_business_once on public.candidate (bid_request_id, lower(btrim(business_name)));

alter table public.candidate enable row level security;

create policy candidate_in_scope on public.candidate
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.candidate to hoa_app;
grant update (outcome, not_considered_at, not_considered_reason) on public.candidate to hoa_app;

------------------------------------------------------------------------------
-- As in the foundation: nothing here grants DELETE or TRUNCATE, and the API
-- roles hold nothing on these tables.
------------------------------------------------------------------------------

revoke delete, truncate on public.bid_request, public.scope_line, public.candidate from hoa_app;
revoke all on public.bid_request, public.scope_line, public.candidate from anon, authenticated, service_role;
