-- Publishing the Bid List to the Owner Area (D-010, D-013, D-046, D-088).
--
-- * The Manager Publishes a prepared Bid List version. Publishing is never
--   automatic: a correction after close prepares a new version, which waits to be
--   Published in its turn.
-- * Each Publish is an insert-only record of who published, when, and the typed
--   authorising director (D-010). None of it is shown to owners.
-- * A Bid List is a generated posting, so it needs no (5)(g) confirmation (D-088).
-- * Which Bid Lists the Owner Area shows, and for how long, is worked out when it
--   is read: 12 months after the close date (§ 720.303(4)(b)1.e). Nothing is
--   removed; every version stays in the Workspace.

create table public.bid_list_publication (
  -- A version is Published once.
  bid_list_version_id uuid primary key,
  association_id uuid not null,
  bid_request_id uuid not null,

  -- The publication record (D-010). Never shown in the Owner Area.
  published_at timestamptz not null,
  publisher_id uuid not null,
  publisher_name text not null check (btrim(publisher_name) <> ''),
  authorising_director text not null check (btrim(authorising_director) <> ''),

  foreign key (association_id, bid_request_id, bid_list_version_id)
    references public.bid_list_version (association_id, bid_request_id, id)
);

create index bid_list_publication_by_request on public.bid_list_publication (association_id, bid_request_id);

alter table public.bid_list_publication enable row level security;

create policy bid_list_publication_in_scope on public.bid_list_publication
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

-- Insert-only (D-122).
grant select, insert on public.bid_list_publication to hoa_app;

revoke delete, truncate on public.bid_list_publication from hoa_app;
revoke all on public.bid_list_publication from anon, authenticated, service_role;
