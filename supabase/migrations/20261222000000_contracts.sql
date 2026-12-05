-- Contracts, the executory-contracts list and re-bid (D-047, D-048, D-049, D-086,
-- D-096, D-099, D-143).
--
-- * A Contract is a signed written agreement under which the Association or its
--   Parcel Owners have an obligation, with a Vendor or any other party (the
--   Management Firm, a landlord), whether or not it came from a Bid Request
--   (§ 720.303(4)(a)9, (4)(b)1.e). The Manager enters existing ones one at a
--   time (D-099). The end date is optional: an open-ended Contract stays listed
--   until an end is recorded. The first-year value is optional too.
-- * Every change is a new version, insert-only (D-122): entered, corrected or
--   renewed. The latest version is the Contract as it stands. A renewal without
--   re-bidding records the new end date, value, the typed authorising director
--   (D-010) and the renewal's signed file (D-049). One without a 30-day
--   cancellation right records the warning shown; nothing refuses it.
-- * The signed file is the Official Record and stays in the Workspace. A
--   Contract's document reaches owners only when the Manager Publishes it after
--   the (5)(g) confirmation (D-047, D-088): the signed file itself, or a redacted
--   copy. The copy posted is checked for a text layer and tags (D-159). A
--   Contract flagged j or k must have its document Published (D-096); the
--   section checklist shows the gap, and nothing refuses it.
-- * Re-bidding a Contract opens a new Bid Request linked to it (D-049).
-- * Owners never see a value (D-086; L-4): the Owner Area's queries never select it.

------------------------------------------------------------------------------
-- Contracts and their versions
------------------------------------------------------------------------------

create table public.contract (
  id uuid primary key,
  association_id uuid not null references public.association (id),
  created_at timestamptz not null,
  unique (association_id, id)
);

-- What a version records: the Contract as entered, a correction, or a renewal (D-049).
create type public.contract_change as enum ('entered', 'corrected', 'renewed');

create table public.contract_version (
  id uuid primary key,
  association_id uuid not null,
  contract_id uuid not null,
  version integer not null check (version > 0),
  change public.contract_change not null,

  -- The other party: a Vendor, the Management Firm, a landlord. Free text.
  party text not null check (btrim(party) <> ''),
  -- What it is for: "Management agreement", "Pool and spa service".
  subject text not null check (btrim(subject) <> ''),
  -- Dates on the Association's own calendar (D-069). A renewal's signed date is the renewal's.
  signed_on date not null,
  starts_on date not null,
  -- No fixed end date when null (D-086).
  ends_on date,
  -- Optional when there is no Bid Request (D-099). Never shown to owners (L-4).
  first_year_value_cents bigint check (first_year_value_cents > 0),
  -- Whether the Board may cancel on 30 days' notice (§ 720.3055(2)(a)2).
  thirty_day_cancellation boolean not null,
  -- "Director or officer interest (j)" and "Conflict of interest (k)" (D-096).
  director_officer_interest boolean not null,
  conflict_of_interest boolean not null,

  -- The signed file: a PDF, the Official Record, Workspace only. A correction
  -- keeps the one before; a renewal brings its own.
  signed_file_id uuid not null,
  -- The D-159 check of the signed file, which may be posted as it is.
  signed_has_text_layer boolean not null,
  signed_is_tagged boolean not null,

  -- A renewal only: the typed director authorising it (D-010, D-049).
  authorising_director text check (btrim(authorising_director) <> ''),
  -- A renewal only: the warning shown when it has no 30-day cancellation right (D-049).
  warning text check (btrim(warning) <> ''),

  recorded_at timestamptz not null,
  recorded_by_id uuid not null,
  recorded_by_name text not null check (btrim(recorded_by_name) <> ''),

  unique (contract_id, version),
  unique (association_id, contract_id, id),
  foreign key (association_id, contract_id) references public.contract (association_id, id),
  foreign key (association_id, signed_file_id) references public.stored_file (association_id, id),
  constraint contract_ends_after_it_starts check (ends_on is null or ends_on >= starts_on),
  constraint contract_first_version_entered check ((version = 1) = (change = 'entered')),
  constraint contract_renewal_authorised check ((change = 'renewed') = (authorising_director is not null)),
  constraint contract_warning_only_on_renewal check (warning is null or change = 'renewed')
);

create index contract_version_by_contract on public.contract_version (association_id, contract_id, version desc);

------------------------------------------------------------------------------
-- Publishing a Contract's document (D-047, D-088, D-096)
------------------------------------------------------------------------------

create table public.contract_publication (
  id uuid primary key,
  association_id uuid not null,
  contract_id uuid not null,
  -- The signed file whose document this posts. Each is Published once.
  signed_file_id uuid not null,
  -- What owners download: the signed file itself, or a redacted copy of it. A PDF.
  posted_file_id uuid not null,
  posted_has_text_layer boolean not null,
  posted_is_tagged boolean not null,

  -- The publication record (D-010). Never shown in the Owner Area.
  published_at timestamptz not null,
  publisher_id uuid not null,
  publisher_name text not null check (btrim(publisher_name) <> ''),
  authorising_director text not null check (btrim(authorising_director) <> ''),
  -- The (5)(g) confirmation (D-088), every item in the words shown.
  redaction_confirmed text[] not null check (cardinality(redaction_confirmed) > 0),

  unique (contract_id, signed_file_id),
  foreign key (association_id, contract_id) references public.contract (association_id, id),
  foreign key (association_id, signed_file_id) references public.stored_file (association_id, id),
  foreign key (association_id, posted_file_id) references public.stored_file (association_id, id)
);

create index contract_publication_by_contract on public.contract_publication (association_id, contract_id, published_at desc);

create function public.contract_publication_posts_its_own_file() returns trigger
  language plpgsql
as $$
begin
  if not exists (
    select 1 from public.contract_version
      where contract_id = new.contract_id and association_id = new.association_id and signed_file_id = new.signed_file_id
  ) then
    raise exception 'A Contract''s publication posts one of its own signed files.' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger contract_publication_posts_its_own_file
  before insert on public.contract_publication
  for each row execute function public.contract_publication_posts_its_own_file();

------------------------------------------------------------------------------
-- Re-bid (D-049): a Bid Request opened from a Contract keeps the link
------------------------------------------------------------------------------

alter table public.bid_request
  add column rebid_of_contract_id uuid,
  add constraint bid_request_rebid_of_contract
    foreign key (association_id, rebid_of_contract_id) references public.contract (association_id, id);

create index bid_request_by_rebid_contract on public.bid_request (association_id, rebid_of_contract_id)
  where rebid_of_contract_id is not null;

------------------------------------------------------------------------------
-- Scope and grants: every table here is insert-only (D-122). The re-bid link is
-- set when the Bid Request is opened and never changed: no update is granted on it.
------------------------------------------------------------------------------

alter table public.contract enable row level security;
alter table public.contract_version enable row level security;
alter table public.contract_publication enable row level security;

create policy contract_in_scope on public.contract
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());
create policy contract_version_in_scope on public.contract_version
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());
create policy contract_publication_in_scope on public.contract_publication
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.contract, public.contract_version, public.contract_publication to hoa_app;

revoke update, delete, truncate on public.contract, public.contract_version, public.contract_publication from hoa_app;
revoke all on public.contract, public.contract_version, public.contract_publication from anon, authenticated, service_role;
