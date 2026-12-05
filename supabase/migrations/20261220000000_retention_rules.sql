-- Records retention rules (D-089, D-090; § 720.303(4)(c); L-25).
--
-- * The retention rules section holds one document: the rules the Board
--   adopted. New rules are a Replace, a new version of it.
-- * Every version of it records the Board's adoption: its document date is the
--   day the Board adopted it, and it carries the typed director who confirms the
--   adoption (D-010). A version without them can't be added, so rules the Board
--   hasn't adopted can never be Published.
-- * The Manager may start from the app's draft, built from § 720.303(4)(a), and
--   edit it here. Each saved draft is insert-only; the latest is the one shown.
--   Recording the Board's adoption of a draft makes the posted copy from it, and
--   the version records which draft it was made from.
-- * Disposal dates (D-089) are worked out when shown and never stored: nothing
--   is deleted in the first release.

------------------------------------------------------------------------------
-- Saved drafts (D-090)
------------------------------------------------------------------------------

create table public.retention_rules_draft (
  id uuid primary key,
  association_id uuid not null references public.association (id),
  -- Plain text: paragraphs separated by a blank line.
  body text not null check (btrim(body) <> '' and length(body) <= 50000),
  saved_at timestamptz not null,
  -- Insertion order: the latest of two drafts saved at the same instant is the later one.
  sequence bigint generated always as identity,
  saved_by_id uuid not null,
  saved_by_name text not null check (btrim(saved_by_name) <> ''),
  unique (association_id, id)
);

create index retention_rules_draft_latest on public.retention_rules_draft (association_id, sequence desc);

------------------------------------------------------------------------------
-- One retention rules document
------------------------------------------------------------------------------

create unique index association_document_one_retention_rules
  on public.association_document (association_id)
  where section = 'retention_rules';

------------------------------------------------------------------------------
-- The Board's adoption, on every version of the rules (D-090)
------------------------------------------------------------------------------

alter table public.association_document_version
  -- The typed director confirming the Board adopted this version. Not a director login (D-010).
  add column adoption_director text check (adoption_director is null or btrim(adoption_director) <> ''),
  -- The saved draft the posted copy was made from, when it was made by the app.
  add column retention_rules_draft_id uuid,
  add constraint association_document_version_draft_in_association
    foreign key (association_id, retention_rules_draft_id) references public.retention_rules_draft (association_id, id),
  add constraint association_document_version_draft_is_adopted
    check (retention_rules_draft_id is null or adoption_director is not null);

create function public.association_document_version_adoption_fits_section() returns trigger
  language plpgsql
as $$
declare
  document_section public.association_document_section;
begin
  select section into document_section from public.association_document
    where id = new.document_id and association_id = new.association_id;
  if document_section = 'retention_rules' and new.adoption_director is null then
    raise exception 'Retention rules record the Board''s adoption date and the director confirming it.' using errcode = '23514';
  end if;
  if document_section <> 'retention_rules' and new.adoption_director is not null then
    raise exception 'Only the retention rules record the Board''s adoption.' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger association_document_version_adoption_fits_section
  before insert on public.association_document_version
  for each row execute function public.association_document_version_adoption_fits_section();

------------------------------------------------------------------------------
-- Scope and grants: insert-only (D-122).
------------------------------------------------------------------------------

alter table public.retention_rules_draft enable row level security;

create policy retention_rules_draft_in_scope on public.retention_rules_draft
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.retention_rules_draft to hoa_app;

revoke update, delete, truncate on public.retention_rules_draft from hoa_app;
revoke all on public.retention_rules_draft from anon, authenticated, service_role;
