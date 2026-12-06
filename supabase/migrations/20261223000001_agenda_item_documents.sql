-- Agenda Item documents and the Bid Request agenda item (D-054, D-076, D-080,
-- D-082, D-088, D-159; § 720.303(4)(b)1.l–m, § 720.306(1)(e)).
--
-- * A Bid Request item names its Bid Request, on the working copy and on each
--   published version, so a correction that changes it is a change to the agenda.
-- * Each document on an Agenda Item has two settings: posted to the Owner Area,
--   and included in the Board Packet. Which may be chosen depends on the meeting
--   and the item's kind (D-080); the app applies that, so these columns hold the
--   Manager's choices.
-- * A document has insert-only versions. Replacing one adds a version and never
--   versions the Notice.
-- * Each Publish of a version to the Owner Area is an insert-only record: who,
--   when, the typed authorising director (D-010), the (5)(g) confirmation
--   (D-088), and the late check against the document's own deadline. None of it
--   is shown to owners. A closed-session document is never Published (L-24).

------------------------------------------------------------------------------
-- The Bid Request item (D-076, D-082)
------------------------------------------------------------------------------

alter table public.agenda_item
  add column bid_request_id uuid,
  add constraint agenda_item_bid_request_in_association
    foreign key (association_id, bid_request_id) references public.bid_request (association_id, id),
  add constraint bid_request_item_names_its_bid_request check ((kind = 'bid_request') = (bid_request_id is not null));

grant update (bid_request_id) on public.agenda_item to hoa_app;

alter table public.notice_version_agenda_item
  add column bid_request_id uuid,
  add constraint notice_version_agenda_item_bid_request_in_association
    foreign key (association_id, bid_request_id) references public.bid_request (association_id, id),
  add constraint bid_request_item_names_its_bid_request check ((kind = 'bid_request') = (bid_request_id is not null));

------------------------------------------------------------------------------
-- Where each document goes (D-080)
------------------------------------------------------------------------------

alter table public.agenda_item_document
  add constraint agenda_item_document_in_association unique (association_id, id),
  -- Documents attached so far were kept in the Workspace: a Board Meeting's
  -- default, the Board Packet only.
  add column posted boolean not null default false,
  add column in_board_packet boolean not null default true;

alter table public.agenda_item_document
  alter column posted drop default,
  alter column in_board_packet drop default;

grant update (posted, in_board_packet) on public.agenda_item_document to hoa_app;

------------------------------------------------------------------------------
-- Versions: insert-only (D-080, D-122)
------------------------------------------------------------------------------

create table public.agenda_item_document_version (
  id uuid primary key,
  association_id uuid not null,
  document_id uuid not null,
  version integer not null check (version > 0),
  title text not null check (btrim(title) <> ''),
  -- A PDF: what owners download once it is Published, and what the Board Packet carries.
  file_id uuid not null,
  -- The D-159 check at upload. A warning in the Workspace; never shown to owners.
  has_text_layer boolean not null,
  is_tagged boolean not null,
  added_at timestamptz not null,

  unique (document_id, version),
  unique (association_id, document_id, id),
  foreign key (association_id, document_id) references public.agenda_item_document (association_id, id),
  foreign key (association_id, file_id) references public.stored_file (association_id, id)
);

create index agenda_item_document_version_by_document
  on public.agenda_item_document_version (association_id, document_id, version desc);

-- Each document attached so far becomes its own version 1. It was never checked
-- at upload, so it is read as failing the check: a warning, never a refusal.
insert into public.agenda_item_document_version
  (id, association_id, document_id, version, title, file_id, has_text_layer, is_tagged, added_at)
select gen_random_uuid(), association_id, id, 1, title, file_id, false, false, attached_at
from public.agenda_item_document;

alter table public.agenda_item_document
  drop column title,
  drop column file_id;

------------------------------------------------------------------------------
-- Publishing a version to the Owner Area (D-010, D-080, D-088): insert-only
------------------------------------------------------------------------------

create table public.agenda_item_document_publication (
  -- A version is Published once.
  document_version_id uuid primary key,
  association_id uuid not null,
  document_id uuid not null,

  -- The publication record (D-010). Never shown in the Owner Area.
  published_at timestamptz not null,
  publisher_id uuid not null,
  publisher_name text not null check (btrim(publisher_name) <> ''),
  authorising_director text not null check (btrim(authorising_director) <> ''),
  -- The (5)(g) confirmation (D-088), every item in the words shown.
  redaction_confirmed text[] not null check (cardinality(redaction_confirmed) > 0),

  -- The document's own deadline and the late check at this publish time (D-080):
  -- the Notice's on a Board Meeting, 7 days before a Members' Meeting. Null in an
  -- emergency, which has none. Kept in the Workspace.
  website_deadline timestamptz,
  late boolean not null,
  check (not late or website_deadline is not null),

  foreign key (association_id, document_id, document_version_id)
    references public.agenda_item_document_version (association_id, document_id, id)
);

create index agenda_item_document_publication_by_document
  on public.agenda_item_document_publication (association_id, document_id);

-- Closed-session documents are never posted (D-080, L-24), whatever asks.
create function public.agenda_item_document_publication_not_closed_session() returns trigger
  language plpgsql
as $$
begin
  if exists (
    select 1
      from public.agenda_item_document document
      join public.agenda_item item on item.id = document.agenda_item_id
     where document.id = new.document_id and item.kind = 'closed_session'
  ) then
    raise exception 'A closed-session document is never posted to the Owner Area.' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger agenda_item_document_publication_not_closed_session
  before insert on public.agenda_item_document_publication
  for each row execute function public.agenda_item_document_publication_not_closed_session();

------------------------------------------------------------------------------
-- Scope and grants
------------------------------------------------------------------------------

alter table public.agenda_item_document_version enable row level security;
alter table public.agenda_item_document_publication enable row level security;

create policy agenda_item_document_version_in_scope on public.agenda_item_document_version
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());
create policy agenda_item_document_publication_in_scope on public.agenda_item_document_publication
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.agenda_item_document_version to hoa_app;
grant select, insert on public.agenda_item_document_publication to hoa_app;

revoke update, delete, truncate on public.agenda_item_document_version, public.agenda_item_document_publication
  from hoa_app;
revoke all on public.agenda_item_document_version, public.agenda_item_document_publication
  from anon, authenticated, service_role;
