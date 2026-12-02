-- Notices: a draft edited freely, and insert-only published versions (D-010,
-- D-011, D-075, D-077, D-081, D-122).
--
-- * A Notice's own row is its working copy: the draft the Manager edits until
--   Publish. Its Agenda Items keep their identity from draft to version; one
--   taken off the draft keeps its row with no position, since nothing is deleted.
-- * Each Publish writes a version with a copy of the agenda. Versions are
--   insert-only and carry the publication record: who published, when, the typed
--   authorising director, and the late check made at that moment.

------------------------------------------------------------------------------
-- Meeting type and kind (D-075)
------------------------------------------------------------------------------

create type public.meeting_type as enum ('board_meeting', 'members_meeting');
create type public.meeting_kind as enum ('regular', 'emergency', 'annual', 'special', 'adjourned');

------------------------------------------------------------------------------
-- Notice: the working copy
------------------------------------------------------------------------------

create table public.notice (
  id uuid primary key,
  association_id uuid not null references public.association (id),
  created_at timestamptz not null,

  meeting_type public.meeting_type not null,
  meeting_kind public.meeting_kind not null,
  -- The meeting's date and start time on the Association's own clock (D-069).
  meeting_date date not null,
  start_time time not null,
  place text not null check (btrim(place) <> ''),
  remote_joining text check (btrim(remote_joining) <> ''),
  other_information text check (btrim(other_information) <> ''),
  -- Typed, not a director login (D-010). Required by Publish, not by the draft.
  authorising_director text check (btrim(authorising_director) <> ''),

  unique (association_id, id),
  constraint meeting_kind_fits_type check (
    (meeting_type = 'board_meeting' and meeting_kind in ('regular', 'emergency'))
    or (meeting_type = 'members_meeting' and meeting_kind in ('annual', 'special', 'adjourned'))
  )
);

create index notice_by_meeting on public.notice (association_id, meeting_date, start_time);

alter table public.notice enable row level security;

create policy notice_in_scope on public.notice
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.notice to hoa_app;
grant update (
  meeting_type, meeting_kind, meeting_date, start_time, place, remote_joining, other_information,
  authorising_director
) on public.notice to hoa_app;

------------------------------------------------------------------------------
-- Agenda Items on the working copy (D-076)
------------------------------------------------------------------------------

create table public.agenda_item (
  id uuid primary key,
  association_id uuid not null,
  notice_id uuid not null,
  created_at timestamptz not null,
  -- Where it sits on the draft's agenda, from 1; null once taken off the draft.
  position smallint check (position > 0),
  title text not null check (btrim(title) <> ''),
  description text check (btrim(description) <> ''),

  foreign key (association_id, notice_id) references public.notice (association_id, id),
  unique (association_id, id),
  -- Deferred, so items can swap places within one transaction.
  constraint agenda_item_position_taken_once unique (notice_id, position) deferrable initially deferred
);

alter table public.agenda_item enable row level security;

create policy agenda_item_in_scope on public.agenda_item
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.agenda_item to hoa_app;
grant update (position, title, description) on public.agenda_item to hoa_app;

------------------------------------------------------------------------------
-- Published versions (D-010, D-011, D-077, D-081): insert-only
------------------------------------------------------------------------------

create table public.notice_version (
  id uuid primary key,
  association_id uuid not null,
  notice_id uuid not null,
  version smallint not null check (version > 0),

  -- The publication record (D-010). Never shown on the Public Site.
  published_at timestamptz not null,
  publisher_id uuid not null,
  publisher_name text not null check (btrim(publisher_name) <> ''),
  authorising_director text not null check (btrim(authorising_director) <> ''),

  -- What was published.
  meeting_type public.meeting_type not null,
  meeting_kind public.meeting_kind not null,
  meeting_date date not null,
  start_time time not null,
  -- The zone the meeting's time was read in when this version was published.
  time_zone text not null check (btrim(time_zone) <> ''),
  place text not null check (btrim(place) <> ''),
  remote_joining text check (btrim(remote_joining) <> ''),
  other_information text check (btrim(other_information) <> ''),

  -- The late check at this version's own publish time (D-025, D-077). A late
  -- version was published only once its warning was acknowledged. The warning
  -- stays in the Workspace and never reaches the Public Site.
  website_deadline timestamptz,
  late boolean not null,
  check (not late or website_deadline is not null),

  foreign key (association_id, notice_id) references public.notice (association_id, id),
  unique (notice_id, version),
  unique (association_id, id),
  constraint meeting_kind_fits_type check (
    (meeting_type = 'board_meeting' and meeting_kind in ('regular', 'emergency'))
    or (meeting_type = 'members_meeting' and meeting_kind in ('annual', 'special', 'adjourned'))
  )
);

create index notice_version_by_notice on public.notice_version (association_id, notice_id, version desc);

alter table public.notice_version enable row level security;

create policy notice_version_in_scope on public.notice_version
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.notice_version to hoa_app;

-- The agenda as a version published it.
create table public.notice_version_agenda_item (
  association_id uuid not null,
  notice_version_id uuid not null,
  agenda_item_id uuid not null,
  position smallint not null check (position > 0),
  title text not null check (btrim(title) <> ''),
  description text check (btrim(description) <> ''),

  primary key (notice_version_id, position),
  unique (notice_version_id, agenda_item_id),
  foreign key (association_id, notice_version_id) references public.notice_version (association_id, id),
  foreign key (association_id, agenda_item_id) references public.agenda_item (association_id, id)
);

alter table public.notice_version_agenda_item enable row level security;

create policy notice_version_agenda_item_in_scope on public.notice_version_agenda_item
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.notice_version_agenda_item to hoa_app;

------------------------------------------------------------------------------
-- As in the foundation: nothing here grants DELETE or TRUNCATE, and the API
-- roles hold nothing on these tables.
------------------------------------------------------------------------------

revoke delete, truncate on public.notice, public.agenda_item, public.notice_version,
  public.notice_version_agenda_item from hoa_app;
revoke all on public.notice, public.agenda_item, public.notice_version, public.notice_version_agenda_item
  from anon, authenticated, service_role;
