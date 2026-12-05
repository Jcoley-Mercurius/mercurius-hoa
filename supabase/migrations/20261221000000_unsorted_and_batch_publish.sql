-- Upload several, the Unsorted tray and batch Publish (D-141, D-142, D-159).
--
-- * Upload several keeps files in the Association's Unsorted tray: any file
--   type, before or after launch, seen only in the Workspace. Nothing in the
--   tray is a document yet, so nothing in it can be Published: a Publish is a
--   record against a document version, and an unsorted file is not one.
-- * A PDF is checked for a text layer and tags when it is uploaded (D-159). The
--   result is kept on the file and carried onto the document if the file
--   becomes its posted copy when sorted.
-- * The Manager sorts each file into one section, as a new document: a base
--   document, an amendment, a fiscal year's budget or report, or a director's
--   certificate, with its title and its own date. The app never suggests a
--   section. The document's first version records the file it was sorted from,
--   which is either its posted copy or, when the Manager posts a redacted copy,
--   its original. A file is sorted once; it then leaves the tray.
-- * A batch Publish is one (5)(g) confirmation covering every document the
--   Manager left ticked (D-142). Each document still gets its own publication
--   record, with the confirmation, and its own audit entry; the batch id ties
--   them together.

------------------------------------------------------------------------------
-- The Unsorted tray (D-141)
------------------------------------------------------------------------------

create table public.unsorted_file (
  id uuid primary key,
  association_id uuid not null references public.association (id),
  stored_file_id uuid not null unique,
  -- The D-159 check, for a PDF only; null for any other type. Never shown to owners.
  pdf_has_text_layer boolean,
  pdf_is_tagged boolean,
  uploaded_at timestamptz not null,
  uploaded_by_id uuid not null,
  uploaded_by_name text not null check (btrim(uploaded_by_name) <> ''),
  unique (association_id, id),
  foreign key (association_id, stored_file_id) references public.stored_file (association_id, id),
  check ((pdf_has_text_layer is null) = (pdf_is_tagged is null))
);

create index unsorted_file_by_upload on public.unsorted_file (association_id, uploaded_at);

------------------------------------------------------------------------------
-- Sorting a file into a section
------------------------------------------------------------------------------

alter table public.association_document_version
  -- The Unsorted file this version was sorted from. Each file is sorted once,
  -- into a new document's first version.
  add column unsorted_file_id uuid unique,
  add constraint association_document_version_unsorted_in_association
    foreign key (association_id, unsorted_file_id) references public.unsorted_file (association_id, id),
  add constraint association_document_version_sorted_is_first check (unsorted_file_id is null or version = 1);

create function public.association_document_version_keeps_sorted_file() returns trigger
  language plpgsql
as $$
declare
  sorted_file_id uuid;
begin
  if new.unsorted_file_id is null then
    return new;
  end if;
  select stored_file_id into sorted_file_id from public.unsorted_file
    where id = new.unsorted_file_id and association_id = new.association_id;
  if sorted_file_id is distinct from new.posted_file_id and sorted_file_id is distinct from new.original_file_id then
    raise exception 'A sorted file is the document''s posted copy or its original.' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger association_document_version_keeps_sorted_file
  before insert on public.association_document_version
  for each row execute function public.association_document_version_keeps_sorted_file();

------------------------------------------------------------------------------
-- Batch Publish (D-142)
------------------------------------------------------------------------------

alter table public.association_document_publication
  -- The batch this Publish was confirmed in, if it was. Null for a single Publish.
  add column batch_id uuid;

create index association_document_publication_by_batch on public.association_document_publication (association_id, batch_id)
  where batch_id is not null;

------------------------------------------------------------------------------
-- Scope and grants: insert-only (D-122).
------------------------------------------------------------------------------

alter table public.unsorted_file enable row level security;

create policy unsorted_file_in_scope on public.unsorted_file
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.unsorted_file to hoa_app;

revoke update, delete, truncate on public.unsorted_file from hoa_app;
revoke all on public.unsorted_file from anon, authenticated, service_role;
