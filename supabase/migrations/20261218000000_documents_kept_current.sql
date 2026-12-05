-- Keeping Association documents current (D-087, D-094, D-095).
--
-- * Add amendment: an amendment is a document of its own, filed under its base
--   document in the articles, bylaws or declaration (a–c). A base document is
--   never itself an amendment, and an amendment stays in its base's section.
-- * Replace: a new version of the same document. Owners see only the latest
--   Published version; every earlier version stays in the Workspace (the
--   versions table already allows this).
-- * Insurance expiry: each version of an insurance policy records when it
--   expires, so a renewal is a Replace with its new date. Only insurance
--   policies carry one, and every new one must (D-094).
-- * Remove from Owner Area: an insert-only record, with a reason, against the
--   Published version owners were seeing. Nothing is deleted; the document and
--   every version stay in the Workspace. A removed version is never shown again;
--   a later version can be Published.

------------------------------------------------------------------------------
-- Amendments (D-087)
------------------------------------------------------------------------------

alter table public.association_document
  add column amends_document_id uuid,
  add constraint association_document_amends_in_association
    foreign key (association_id, amends_document_id) references public.association_document (association_id, id),
  add constraint association_document_not_amending_itself check (amends_document_id <> id);

create index association_document_by_base on public.association_document (association_id, amends_document_id)
  where amends_document_id is not null;

create function public.association_document_amends_a_base() returns trigger
  language plpgsql
as $$
declare
  base public.association_document;
begin
  if new.amends_document_id is null then
    return new;
  end if;
  select * into base from public.association_document
    where id = new.amends_document_id and association_id = new.association_id;
  if base.section not in ('articles', 'bylaws', 'declaration') then
    raise exception 'Only the articles, bylaws and declaration take amendments.' using errcode = '23514';
  end if;
  if base.amends_document_id is not null then
    raise exception 'An amendment is filed under its base document, not under another amendment.' using errcode = '23514';
  end if;
  if new.section <> base.section then
    raise exception 'An amendment is in its base document''s section.' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger association_document_amends_a_base
  before insert on public.association_document
  for each row execute function public.association_document_amends_a_base();

------------------------------------------------------------------------------
-- Insurance expiry (D-094, D-095)
------------------------------------------------------------------------------

alter table public.association_document_version
  add column expires_on date;

create function public.association_document_version_expiry_fits_section() returns trigger
  language plpgsql
as $$
declare
  document_section public.association_document_section;
begin
  select section into document_section from public.association_document
    where id = new.document_id and association_id = new.association_id;
  if document_section = 'insurance' and new.expires_on is null then
    raise exception 'An insurance policy records when it expires.' using errcode = '23514';
  end if;
  if document_section <> 'insurance' and new.expires_on is not null then
    raise exception 'Only an insurance policy has an expiry date.' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger association_document_version_expiry_fits_section
  before insert on public.association_document_version
  for each row execute function public.association_document_version_expiry_fits_section();

------------------------------------------------------------------------------
-- Remove from Owner Area (D-087)
------------------------------------------------------------------------------

create table public.association_document_removal (
  -- The Published version owners were seeing. It is removed once, and never shown again.
  document_version_id uuid primary key references public.association_document_publication (document_version_id),
  association_id uuid not null,
  document_id uuid not null,
  removed_at timestamptz not null,
  -- Who removed it, and why. Kept in the Workspace; owners see only that it is gone.
  removed_by_id uuid not null,
  removed_by_name text not null check (btrim(removed_by_name) <> ''),
  reason text not null check (btrim(reason) <> ''),

  foreign key (association_id, document_id, document_version_id)
    references public.association_document_version (association_id, document_id, id)
);

alter table public.association_document_removal enable row level security;

create policy association_document_removal_in_scope on public.association_document_removal
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.association_document_removal to hoa_app;

revoke update, delete, truncate on public.association_document_removal from hoa_app;
revoke all on public.association_document_removal from anon, authenticated, service_role;
