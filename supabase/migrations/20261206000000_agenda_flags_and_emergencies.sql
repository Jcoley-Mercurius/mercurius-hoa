-- Board Meeting agenda flags, item kinds and emergency meetings (D-076, D-078,
-- L-24; § 720.303(2)(b)–(d); § 468.4335(3)).
--
-- * An Agenda Item may carry the Assessment, Parcel-use rule change and Owner
--   petition flags. The strictest sets the Notice's deadline; the app works that
--   out, so nothing here stores a "14-day meeting".
-- * An Agenda Item is plain business, a Manager conflict item or a closed
--   session. Each published version copies the item as it stood, flags and kind
--   included, so the Notices Page prints what each version said.
-- * An emergency Board Meeting carries a reason, kept in the Workspace and never
--   on the Public Site. Each version records the reason it was published with.
-- * Documents attach to an Agenda Item and stay in the Workspace. Posting them to
--   the Owner Area or a Board Packet comes with the Agenda Item documents ticket.

------------------------------------------------------------------------------
-- Agenda Item kinds and flags (D-076)
------------------------------------------------------------------------------

create type public.agenda_item_kind as enum ('business', 'manager_conflict', 'closed_session');
-- (2)(b): the two subjects a Board Meeting may close to members other than directors.
create type public.closed_session_subject as enum ('attorney_litigation', 'personnel');
-- (2)(c)2: a regular assessment needs its statement; a special one also needs 14 days.
create type public.assessment_kind as enum ('regular', 'special');

-- The same columns and rules on the working copy and on each published version.
alter table public.agenda_item
  add column kind public.agenda_item_kind not null default 'business',
  add column closed_session_subject public.closed_session_subject,
  add column assessment public.assessment_kind,
  add column assessment_nature text check (btrim(assessment_nature) <> ''),
  add column parcel_use_rule_change boolean not null default false,
  add column petition_received_on date,
  add column conflict_disclosure text check (btrim(conflict_disclosure) <> ''),
  add constraint closed_session_names_its_subject
    check ((kind = 'closed_session') = (closed_session_subject is not null)),
  add constraint assessment_states_its_nature check ((assessment is null) = (assessment_nature is null)),
  -- § 468.4335(3): a description of the proposed activity and the possible conflict.
  add constraint conflict_item_describes_and_discloses check (
    (kind = 'manager_conflict') = (conflict_disclosure is not null)
    and (kind <> 'manager_conflict' or description is not null)
  );

grant update (
  kind, closed_session_subject, assessment, assessment_nature, parcel_use_rule_change, petition_received_on,
  conflict_disclosure
) on public.agenda_item to hoa_app;

alter table public.notice_version_agenda_item
  add column kind public.agenda_item_kind not null default 'business',
  add column closed_session_subject public.closed_session_subject,
  add column assessment public.assessment_kind,
  add column assessment_nature text check (btrim(assessment_nature) <> ''),
  add column parcel_use_rule_change boolean not null default false,
  add column petition_received_on date,
  add column conflict_disclosure text check (btrim(conflict_disclosure) <> ''),
  add constraint closed_session_names_its_subject
    check ((kind = 'closed_session') = (closed_session_subject is not null)),
  add constraint assessment_states_its_nature check ((assessment is null) = (assessment_nature is null)),
  add constraint conflict_item_describes_and_discloses check (
    (kind = 'manager_conflict') = (conflict_disclosure is not null)
    and (kind <> 'manager_conflict' or description is not null)
  );

------------------------------------------------------------------------------
-- Emergency Board Meetings (D-078)
------------------------------------------------------------------------------

alter table public.notice
  add column emergency_reason text check (btrim(emergency_reason) <> ''),
  add constraint emergency_states_its_reason check ((meeting_kind = 'emergency') = (emergency_reason is not null));

grant update (emergency_reason) on public.notice to hoa_app;

alter table public.notice_version
  add column emergency_reason text check (btrim(emergency_reason) <> ''),
  add constraint emergency_states_its_reason check ((meeting_kind = 'emergency') = (emergency_reason is not null));

------------------------------------------------------------------------------
-- Documents on an Agenda Item: kept in the Workspace (D-076, D-080, D-123)
------------------------------------------------------------------------------

create table public.agenda_item_document (
  id uuid primary key,
  association_id uuid not null,
  agenda_item_id uuid not null,
  file_id uuid not null,
  title text not null check (btrim(title) <> ''),
  attached_at timestamptz not null,
  -- Taken off the item. The row and its file are kept, since nothing is deleted.
  removed_at timestamptz,

  foreign key (association_id, agenda_item_id) references public.agenda_item (association_id, id),
  foreign key (association_id, file_id) references public.stored_file (association_id, id)
);

create index agenda_item_document_by_item on public.agenda_item_document (association_id, agenda_item_id);

alter table public.agenda_item_document enable row level security;

create policy agenda_item_document_in_scope on public.agenda_item_document
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.agenda_item_document to hoa_app;
grant update (removed_at) on public.agenda_item_document to hoa_app;

revoke delete, truncate on public.agenda_item_document from hoa_app;
revoke all on public.agenda_item_document from anon, authenticated, service_role;
