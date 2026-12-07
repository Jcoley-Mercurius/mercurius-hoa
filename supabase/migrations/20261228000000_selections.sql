-- The Selection and the signed Contract (D-012, D-045, D-047, D-082, D-149).
--
-- * The Manager records the Board's Selection: a Candidate with a Bid, the
--   meeting date (from the meeting's Notice, or typed) and the first-year
--   Contract value, kept apart from the Bid because the Board may negotiate.
--   The app never tallies votes; the minutes are the record of the vote.
-- * A Selection for a meeting in the future, or of a Candidate marked Not
--   considered, is recorded with its warning and never refused (D-149).
-- * A Selection is insert-only (D-122). Undoing a failed one, with a reason, is
--   its own insert-only record: the Selection stays in the history and the Bid
--   Request goes back to Bidding closed. At most one Selection stands at a time.
-- * Attaching the signed Contract creates the Contract, linked to its
--   Selection, and the Bid Request becomes Contracted, which is terminal. A
--   Selection with a Contract can't be undone, and an undone one gets none.

------------------------------------------------------------------------------
-- The last two states (D-042)
------------------------------------------------------------------------------

-- Not used in this migration, so the values can be added inside its transaction.
alter type public.bid_request_state add value 'selected';
alter type public.bid_request_state add value 'contracted';

------------------------------------------------------------------------------
-- Selections (D-045): insert-only
------------------------------------------------------------------------------

-- So a Selection can name a Bid version of its own Candidate.
alter table public.bid_version
  add constraint bid_version_of_candidate unique (association_id, bid_request_id, candidate_id, id);

create table public.selection (
  id uuid primary key,
  association_id uuid not null,
  bid_request_id uuid not null,
  recorded_at timestamptz not null,
  -- Insertion order: keeps Selections at the same instant in the order they happened.
  sequence bigint generated always as identity,

  -- The Candidate the Board chose, and the latest version of its Bid when it did.
  candidate_id uuid not null,
  bid_version_id uuid not null,
  -- The meeting's date on the Association's calendar (D-069): the Notice's when
  -- one is linked (D-082), otherwise typed.
  meeting_on date not null,
  -- The meeting's Notice, when it is in the app. The link follows its current version.
  notice_id uuid,
  -- The first-year Contract value (D-032), separate from the Bid (D-045).
  first_year_value_cents bigint not null check (first_year_value_cents > 0),
  -- What the Manager was warned of when recording it, never a refusal: "This
  -- meeting is in the future" (D-149), and a Candidate marked Not considered
  -- (D-110), whose Bid is in neither the Bid Comparison nor the Bid List.
  warnings text[] not null default '{}'
    check (array_position(warnings, null) is null and array_position(warnings, '') is null),

  -- The Manager who recorded it, named as in the audit log.
  recorded_by_id uuid not null,
  recorded_by_name text not null check (btrim(recorded_by_name) <> ''),

  unique (association_id, id),
  unique (association_id, bid_request_id, id),
  foreign key (association_id, bid_request_id) references public.bid_request (association_id, id),
  foreign key (association_id, bid_request_id, candidate_id)
    references public.candidate (association_id, bid_request_id, id),
  foreign key (association_id, bid_request_id, candidate_id, bid_version_id)
    references public.bid_version (association_id, bid_request_id, candidate_id, id),
  foreign key (association_id, notice_id) references public.notice (association_id, id)
);

create index selection_by_request on public.selection (association_id, bid_request_id, recorded_at);

-- Undoing a failed Selection (D-045): with a reason, at most once.
create table public.selection_undo (
  selection_id uuid primary key,
  association_id uuid not null,
  bid_request_id uuid not null,
  undone_at timestamptz not null,
  reason text not null check (btrim(reason) <> ''),
  undone_by_id uuid not null,
  undone_by_name text not null check (btrim(undone_by_name) <> ''),

  foreign key (association_id, bid_request_id, selection_id)
    references public.selection (association_id, bid_request_id, id)
);

-- One Selection stands at a time: another is recorded only once the last is undone.
create function public.selection_one_at_a_time() returns trigger
  language plpgsql
as $$
begin
  if exists (
    select 1 from public.selection s
      where s.bid_request_id = new.bid_request_id and s.association_id = new.association_id
        and not exists (select 1 from public.selection_undo u where u.selection_id = s.id)
  ) then
    raise exception 'A Selection already stands on this Bid Request; undo it first.' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger selection_one_at_a_time
  before insert on public.selection
  for each row execute function public.selection_one_at_a_time();

------------------------------------------------------------------------------
-- The Contract a Selection led to (D-047)
------------------------------------------------------------------------------

alter table public.contract
  add column selection_id uuid,
  add constraint contract_from_selection
    foreign key (association_id, selection_id) references public.selection (association_id, id),
  add constraint contract_one_per_selection unique (selection_id);

-- An undone Selection gets no Contract.
create function public.contract_selection_stands() returns trigger
  language plpgsql
as $$
begin
  if new.selection_id is not null
     and exists (select 1 from public.selection_undo where selection_id = new.selection_id) then
    raise exception 'That Selection was undone, so it has no Contract.' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger contract_selection_stands
  before insert on public.contract
  for each row execute function public.contract_selection_stands();

-- A Selection whose Contract is signed can't be undone.
create function public.selection_undo_before_contract() returns trigger
  language plpgsql
as $$
begin
  if exists (select 1 from public.contract where selection_id = new.selection_id) then
    raise exception 'That Selection''s Contract is signed, so it can''t be undone.' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger selection_undo_before_contract
  before insert on public.selection_undo
  for each row execute function public.selection_undo_before_contract();

------------------------------------------------------------------------------
-- Scope and grants: every table here is insert-only (D-122), and the Contract's
-- link is set when it is created and never changed.
------------------------------------------------------------------------------

alter table public.selection enable row level security;
alter table public.selection_undo enable row level security;

create policy selection_in_scope on public.selection
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());
create policy selection_undo_in_scope on public.selection_undo
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.selection, public.selection_undo to hoa_app;

revoke update, delete, truncate on public.selection, public.selection_undo from hoa_app;
revoke all on public.selection, public.selection_undo from anon, authenticated, service_role;
