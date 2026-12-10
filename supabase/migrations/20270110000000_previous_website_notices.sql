-- An upcoming meeting already noticed on the previous website (D-144).
--
-- * Past Notices from the old site are not brought across. An upcoming meeting
--   already noticed there is re-entered as a new Notice, and the Manager may
--   record when it was first posted on the previous website, with optional
--   evidence: a screenshot or PDF.
-- * The record is an Official Record kept in the Workspace. Each one is an
--   insert-only version; the latest counts. Its evidence is never Published
--   (D-092): nothing here, or anywhere, Publishes it.
-- * With a record, the Workspace shows "Noticed earlier on the previous website"
--   in place of the late warning. The late check still runs on the Mercurius HOA
--   publish time and is kept on each version as before. The Notices Page shows
--   only the Mercurius HOA publish time.

create table public.notice_previous_posting (
  id uuid primary key,
  association_id uuid not null,
  notice_id uuid not null,
  -- A correction is the next version; every earlier one is kept.
  version integer not null check (version > 0),
  -- When the Notice was first posted on the previous website, as the Manager recorded it.
  first_posted_at timestamptz not null,
  -- Optional: a screenshot or PDF, served only to the Association's Managers.
  evidence_file_id uuid,
  recorded_at timestamptz not null,
  recorder_id uuid not null,
  recorder_name text not null check (btrim(recorder_name) <> ''),
  -- It was posted on the old site before it was recorded here.
  check (first_posted_at <= recorded_at),
  unique (notice_id, version),
  foreign key (association_id, notice_id) references public.notice (association_id, id),
  foreign key (association_id, evidence_file_id) references public.stored_file (association_id, id)
);

create index notice_previous_posting_by_notice
  on public.notice_previous_posting (association_id, notice_id, version desc);

alter table public.notice_previous_posting enable row level security;

create policy notice_previous_posting_in_scope on public.notice_previous_posting
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

-- Read-only once the Association has left (D-073).
create policy notice_previous_posting_not_read_only_insert on public.notice_previous_posting
  as restrictive for insert to hoa_app
  with check (not public.association_read_only(association_id));
create policy notice_previous_posting_not_read_only_update on public.notice_previous_posting
  as restrictive for update to hoa_app
  using (not public.association_read_only(association_id))
  with check (not public.association_read_only(association_id));

grant select, insert on public.notice_previous_posting to hoa_app;
revoke update, delete, truncate on public.notice_previous_posting from hoa_app;
revoke all on public.notice_previous_posting from anon, authenticated, service_role;
