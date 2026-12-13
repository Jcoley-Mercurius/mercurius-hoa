-- Video-conference Notices, both chapters, and their recordings (D-265, D-272;
-- § 718.112(2)(b)5., (c)1., (d)2.; § 718.111(12)(a)6., (g)2.f).
--
-- * A Notice of either chapter may be held by video conference. Its working copy
--   edits freely, so a draft may lack the meeting link or telephone number. A
--   published version held by video conference carries both, and its place,
--   always required, is the physical address where owners attend in person: the
--   one hard stop in the condominium work (D-272). A Notice not held by video
--   conference has neither.
-- * The recording of a meeting held by video conference is an Association
--   document tied to its Notice: a condominium's under Meeting recordings (item
--   f), a Chapter 720 Association's, optional, under Other documents (D-265).
--   A Notice has one; Replace adds versions to it.
-- * A recording's posted copy is a link to it, or a file of any type, such as the
--   video itself. Every other document's posted copy is still a PDF, so the
--   accessibility check is null only on a recording that isn't one.

------------------------------------------------------------------------------
-- Held by video conference (D-265, D-272)
------------------------------------------------------------------------------

alter table public.notice
  add column video_conference boolean not null default false,
  add column meeting_link text
    check (meeting_link is null or (meeting_link ~ '^https?://\S+$' and length(meeting_link) <= 2000)),
  add column conference_phone text
    check (conference_phone is null or (btrim(conference_phone) <> '' and length(conference_phone) <= 100)),
  add constraint notice_video_conference_details
    check (video_conference or (meeting_link is null and conference_phone is null));

grant update (video_conference, meeting_link, conference_phone) on public.notice to hoa_app;

alter table public.notice_version
  add column video_conference boolean not null default false,
  add column meeting_link text
    check (meeting_link is null or (meeting_link ~ '^https?://\S+$' and length(meeting_link) <= 2000)),
  add column conference_phone text
    check (conference_phone is null or (btrim(conference_phone) <> '' and length(conference_phone) <= 100)),
  -- D-272: all three or none. The place is required on every version already.
  add constraint notice_version_video_conference_complete check (
    case when video_conference then meeting_link is not null and conference_phone is not null
         else meeting_link is null and conference_phone is null
    end
  );

------------------------------------------------------------------------------
-- A recording is tied to its Notice
------------------------------------------------------------------------------

alter table public.association_document
  add column notice_id uuid,
  add constraint association_document_recording_of
    foreign key (association_id, notice_id) references public.notice (association_id, id),
  add constraint association_document_recording_section
    check (notice_id is null or section in ('recordings', 'other_documents'));

create unique index association_document_one_recording_per_notice
  on public.association_document (notice_id) where notice_id is not null;

------------------------------------------------------------------------------
-- A recording's posted copy: a link, or a file of any type
------------------------------------------------------------------------------

alter table public.association_document_version
  alter column posted_file_id drop not null,
  alter column posted_has_text_layer drop not null,
  alter column posted_is_tagged drop not null,
  add column posted_link text
    check (posted_link is null or (posted_link ~ '^https?://\S+$' and length(posted_link) <= 2000)),
  -- A link version has neither file, so "the original isn't the posted copy" holds only when there is an original.
  drop constraint association_document_version_check,
  add constraint association_document_version_original_not_posted
    check (original_file_id is null or original_file_id is distinct from posted_file_id),
  add constraint association_document_version_posted_once check ((posted_file_id is null) <> (posted_link is null)),
  add constraint association_document_version_checked_together
    check ((posted_has_text_layer is null) = (posted_is_tagged is null));

-- Only a recording is posted as a link or as a file that isn't a PDF, and only a
-- posted PDF carries the accessibility check.
create function public.association_document_version_posted_copy_fits() returns trigger
  language plpgsql
  set search_path = ''
as $$
declare
  v_recording boolean;
  v_pdf boolean;
begin
  select d.section = 'recordings' or d.notice_id is not null into v_recording
    from public.association_document d
    where d.id = new.document_id and d.association_id = new.association_id;
  if new.posted_link is not null then
    v_pdf := false;
  else
    select f.content_type = 'application/pdf' into v_pdf
      from public.stored_file f
      where f.id = new.posted_file_id and f.association_id = new.association_id;
    -- No such file of the Association's: the foreign key refuses it.
    if v_pdf is null then
      return new;
    end if;
  end if;
  if not coalesce(v_recording, false) and not coalesce(v_pdf, false) then
    raise exception 'Only a meeting recording is posted as a link or as a file that isn''t a PDF.' using errcode = '23514';
  end if;
  if coalesce(v_pdf, false) <> (new.posted_has_text_layer is not null) then
    raise exception 'A posted PDF, and only a posted PDF, carries its accessibility check.' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger association_document_version_posted_copy_fits
  before insert on public.association_document_version
  for each row execute function public.association_document_version_posted_copy_fits();
