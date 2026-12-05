-- Association documents (D-085, D-088, D-092, D-094, D-095, D-100, D-159).
--
-- * The Owner Area has one Association documents page with fixed sections in
--   statutory order: § 720.303(4)(b)1 a–k, then the records retention rules
--   ((4)(c)), then Other documents. Section e (contracts and bids) is generated
--   from Bid Lists and Contracts, so nothing is uploaded into it here.
-- * Each document belongs to exactly one section. Its versions carry a posted
--   copy (a PDF, what owners download) and, when the posted copy was redacted,
--   the original (any file type, Workspace only, the Official Record) (D-088,
--   D-100). The app never redacts.
-- * The posted copy is checked at upload for a text layer and tags (D-159). The
--   result is kept on the version as a warning for the Workspace; it never blocks
--   a Publish and is never shown to owners.
-- * Each Publish is an insert-only record of who published, when, the typed
--   authorising director (D-010) and the (5)(g) confirmation (D-088;
--   § 720.303(4)(b)4). None of it is shown to owners.
-- * A Manager may confirm "None as of <date>" for a section with nothing to post
--   (D-094, D-095). Confirmations are insert-only; the latest counts.
-- * The records D-092 and D-144 name are never Published: they have no place
--   here, and the Publish command refuses them by name.

create type public.association_document_section as enum (
  'articles',                    -- (a)
  'bylaws',                      -- (b)
  'declaration',                 -- (c)
  'rules',                       -- (d)
  'budgets',                     -- (f)
  'financial_reports',           -- (g)
  'insurance',                   -- (h)
  'director_certifications',     -- (i)
  'director_officer_contracts',  -- (j)
  'conflict_documents',          -- (k)
  'retention_rules',             -- (4)(c)
  'other_documents'              -- voluntary postings
);

------------------------------------------------------------------------------
-- A kept file's own name, as the browser gave it
------------------------------------------------------------------------------

-- An original may be any file type (D-100), so a download needs its name to be
-- usable. Optional: earlier uses don't record one.
alter table public.stored_file
  add column file_name text check (file_name is null or (btrim(file_name) <> '' and length(file_name) <= 255));

------------------------------------------------------------------------------
-- Documents and their versions
------------------------------------------------------------------------------

create table public.association_document (
  id uuid primary key,
  association_id uuid not null references public.association (id),
  section public.association_document_section not null,
  created_at timestamptz not null,
  unique (association_id, id)
);

create index association_document_by_section on public.association_document (association_id, section);

create table public.association_document_version (
  id uuid primary key,
  association_id uuid not null,
  document_id uuid not null,
  version integer not null check (version > 0),
  title text not null check (btrim(title) <> ''),
  -- The Manager-entered date: effective, adopted or recorded (D-100).
  document_date date not null,
  -- What owners download once Published: always a PDF (D-100).
  posted_file_id uuid not null,
  -- The original, when the posted copy was redacted from it. Workspace only (D-088).
  original_file_id uuid,
  -- The D-159 check of the posted copy at upload. Never shown to owners.
  posted_has_text_layer boolean not null,
  posted_is_tagged boolean not null,
  added_at timestamptz not null,
  added_by_id uuid not null,
  added_by_name text not null check (btrim(added_by_name) <> ''),
  unique (document_id, version),
  unique (association_id, document_id, id),
  foreign key (association_id, document_id) references public.association_document (association_id, id),
  foreign key (association_id, posted_file_id) references public.stored_file (association_id, id),
  foreign key (association_id, original_file_id) references public.stored_file (association_id, id),
  check (original_file_id is distinct from posted_file_id)
);

------------------------------------------------------------------------------
-- Publishing to the Owner Area
------------------------------------------------------------------------------

create table public.association_document_publication (
  -- A version is Published once.
  document_version_id uuid primary key,
  association_id uuid not null,
  document_id uuid not null,

  -- The publication record (D-010). Never shown in the Owner Area.
  published_at timestamptz not null,
  publisher_id uuid not null,
  publisher_name text not null check (btrim(publisher_name) <> ''),
  authorising_director text not null check (btrim(authorising_director) <> ''),
  -- The (5)(g) confirmation (D-088): every item of the checklist as the
  -- Manager confirmed it, in the words shown.
  redaction_confirmed text[] not null check (cardinality(redaction_confirmed) > 0),

  foreign key (association_id, document_id, document_version_id)
    references public.association_document_version (association_id, document_id, id)
);

create index association_document_publication_by_document
  on public.association_document_publication (association_id, document_id);

------------------------------------------------------------------------------
-- "None as of <date>"
------------------------------------------------------------------------------

create table public.association_document_none (
  id uuid primary key,
  association_id uuid not null references public.association (id),
  -- Only the sections where having nothing to post is a lawful answer (D-094):
  -- no rules adopted (d), and no director or officer contracts (j) or conflict
  -- documents (k).
  section public.association_document_section not null
    check (section in ('rules', 'director_officer_contracts', 'conflict_documents')),
  -- On the Association's calendar, the day it was confirmed.
  none_as_of date not null,
  confirmed_at timestamptz not null,
  confirmed_by_id uuid not null,
  confirmed_by_name text not null check (btrim(confirmed_by_name) <> '')
);

create index association_document_none_by_section on public.association_document_none (association_id, section);

------------------------------------------------------------------------------
-- Scope and grants: every table here is insert-only (D-122).
------------------------------------------------------------------------------

alter table public.association_document enable row level security;
alter table public.association_document_version enable row level security;
alter table public.association_document_publication enable row level security;
alter table public.association_document_none enable row level security;

create policy association_document_in_scope on public.association_document
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());
create policy association_document_version_in_scope on public.association_document_version
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());
create policy association_document_publication_in_scope on public.association_document_publication
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());
create policy association_document_none_in_scope on public.association_document_none
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.association_document to hoa_app;
grant select, insert on public.association_document_version to hoa_app;
grant select, insert on public.association_document_publication to hoa_app;
grant select, insert on public.association_document_none to hoa_app;

revoke update, delete, truncate on public.association_document from hoa_app;
revoke update, delete, truncate on public.association_document_version from hoa_app;
revoke update, delete, truncate on public.association_document_publication from hoa_app;
revoke update, delete, truncate on public.association_document_none from hoa_app;
revoke all on public.association_document from anon, authenticated, service_role;
revoke all on public.association_document_version from anon, authenticated, service_role;
revoke all on public.association_document_publication from anon, authenticated, service_role;
revoke all on public.association_document_none from anon, authenticated, service_role;
