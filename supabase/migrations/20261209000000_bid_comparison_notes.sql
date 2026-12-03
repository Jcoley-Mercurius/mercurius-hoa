-- The Manager's notes on the Bid Comparison (D-022, D-053): one on each Bid and
-- one overall, each labelled with the name of the Manager who wrote it.
--
-- * A note is its own record, not part of a Bid version. Writing or changing one
--   never makes a new version of the Vendor's Bid, so it needs no reason and
--   raises no possible-duplicate flag (D-108), and it is credited to the Manager
--   who wrote it, not to whoever entered the Bid.
-- * Insert-only (D-122): the latest row for a Bid, or for the Bid Request
--   overall, is the note as it stands; a row with no text clears it. Every
--   earlier wording is kept.
-- * The Bid Comparison is computed when it is read; nothing of it is stored.

create table public.bid_comparison_note (
  id uuid primary key,
  association_id uuid not null,
  bid_request_id uuid not null,
  -- The Candidate whose Bid the note is on; null for the overall note.
  candidate_id uuid,
  written_at timestamptz not null,
  -- Insertion order: keeps notes written at the same instant in the order written.
  sequence bigint generated always as identity,
  -- Who wrote it, named as in the audit log. Only a Manager writes notes (D-053).
  written_by_id uuid not null,
  written_by_name text not null check (btrim(written_by_name) <> ''),
  -- Null when the Manager cleared the note.
  body text check (btrim(body) <> ''),

  foreign key (association_id, bid_request_id) references public.bid_request (association_id, id),
  -- A Bid's note is on a Candidate of the same Bid Request. With candidate_id
  -- null (the overall note) the key is not checked.
  foreign key (association_id, bid_request_id, candidate_id)
    references public.candidate (association_id, bid_request_id, id)
);

create index bid_comparison_note_by_request on public.bid_comparison_note (association_id, bid_request_id);

alter table public.bid_comparison_note enable row level security;

create policy bid_comparison_note_in_scope on public.bid_comparison_note
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

-- Insert-only (D-122).
grant select, insert on public.bid_comparison_note to hoa_app;
revoke delete, truncate on public.bid_comparison_note from hoa_app;
revoke all on public.bid_comparison_note from anon, authenticated, service_role;

------------------------------------------------------------------------------
-- The note on each Bid moves here from the Bid version (D-053 refines D-052's
-- "the Manager's note"). Nothing has been released, so no note is carried over.
------------------------------------------------------------------------------

alter table public.bid_version drop column manager_note;
