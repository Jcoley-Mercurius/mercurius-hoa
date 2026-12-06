-- Members' Meeting Notices (D-075, D-077, D-079, D-092; § 720.306(4), (5), (7);
-- L-12, L-13, L-15).
--
-- * A special Members' Meeting states its purposes (§ 720.306(4)). The draft may
--   leave them out while it is written; every published version of a special
--   meeting carries them, and no other meeting has any.
-- * An adjourned Members' Meeting names the Notice of the meeting that was
--   adjourned. If its new date, time and place were announced before
--   adjournment (§ 720.306(7)), the Manager ticks that, and its Notice is
--   optional: published, it has no deadline and is never late.
-- * A Members' Meeting Notice has an affidavit slot (L-15): the signed evidence
--   of the mailed notice, an Official Record kept in the Workspace. Each upload
--   is an insert-only version. Nothing here, or anywhere, Publishes it (D-092).
------------------------------------------------------------------------------
-- The working copy
------------------------------------------------------------------------------
alter table public.notice
  add column purposes text check (btrim(purposes) <> ''),
  add column adjourned_from_notice_id uuid,
  add column announced_before_adjournment boolean not null default false,
  add constraint notice_adjourned_from_in_association
    foreign key (association_id, adjourned_from_notice_id) references public.notice (association_id, id),
  add constraint notice_not_adjourned_from_itself check (adjourned_from_notice_id <> id),
  add constraint purposes_only_for_a_special_meeting check (purposes is null or meeting_kind = 'special'),
  add constraint adjourned_from_only_for_an_adjourned_meeting
    check (adjourned_from_notice_id is null or meeting_kind = 'adjourned'),
  add constraint announced_only_for_an_adjourned_meeting
    check (not announced_before_adjournment or meeting_kind = 'adjourned');

grant update (purposes, adjourned_from_notice_id, announced_before_adjournment) on public.notice to hoa_app;

------------------------------------------------------------------------------
-- Each published version
------------------------------------------------------------------------------
-- Every version so far is a Board Meeting's, so none needs a value.
alter table public.notice_version
  add column purposes text check (btrim(purposes) <> ''),
  add column adjourned_from_notice_id uuid,
  add column announced_before_adjournment boolean not null default false,
  add constraint notice_version_adjourned_from_in_association
    foreign key (association_id, adjourned_from_notice_id) references public.notice (association_id, id),
  add constraint notice_version_not_adjourned_from_itself check (adjourned_from_notice_id <> notice_id),
  -- § 720.306(4): "the purpose or purposes" of a special meeting, on its notice.
  add constraint special_meeting_states_its_purposes check ((meeting_kind = 'special') = (purposes is not null)),
  add constraint adjourned_meeting_names_its_original
    check ((meeting_kind = 'adjourned') = (adjourned_from_notice_id is not null)),
  add constraint announced_only_for_an_adjourned_meeting
    check (not announced_before_adjournment or meeting_kind = 'adjourned'),
  -- An optional Notice has nothing to be late for (D-077).
  add constraint announced_meeting_has_no_deadline
    check (not announced_before_adjournment or (website_deadline is null and not late));

------------------------------------------------------------------------------
-- The notice affidavit (D-079, D-092, L-15): insert-only, never Published
------------------------------------------------------------------------------
create table public.notice_affidavit (
  id uuid primary key,
  association_id uuid not null,
  notice_id uuid not null,
  -- A replacement is the next version; every earlier one is kept.
  version integer not null check (version > 0),
  -- The signed affidavit as a PDF, served only to the Association's Managers.
  file_id uuid not null,
  uploaded_at timestamptz not null,
  uploader_id uuid not null,
  uploader_name text not null check (btrim(uploader_name) <> ''),
  unique (notice_id, version),
  foreign key (association_id, notice_id) references public.notice (association_id, id),
  foreign key (association_id, file_id) references public.stored_file (association_id, id)
);

create index notice_affidavit_by_notice on public.notice_affidavit (association_id, notice_id, version desc);

-- § 720.306(5)'s affidavit is evidence of a Members' Meeting's notice.
create function public.notice_affidavit_for_a_members_meeting() returns trigger
  language plpgsql
as $$
begin
  if not exists (
    select 1 from public.notice where id = new.notice_id and meeting_type = 'members_meeting'
  ) then
    raise exception 'Only a Members'' Meeting Notice has an affidavit.' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger notice_affidavit_for_a_members_meeting
  before insert on public.notice_affidavit
  for each row execute function public.notice_affidavit_for_a_members_meeting();

alter table public.notice_affidavit enable row level security;

create policy notice_affidavit_in_scope on public.notice_affidavit
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.notice_affidavit to hoa_app;
revoke update, delete, truncate on public.notice_affidavit from hoa_app;
revoke all on public.notice_affidavit from anon, authenticated, service_role;
