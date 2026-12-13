-- A condominium's notice duties, affidavits and owner questions (D-264, D-267,
-- D-273 to D-275; § 718.112(2)(c)–(e), § 718.111(12)(g)2.r).
--
-- * An Agenda Item may carry the Proposed annual budget flag: a budget meeting,
--   at a Board Meeting or a Unit Owners' Meeting, whose notice and proposed
--   budget are delivered 14 days ahead (§ 718.112(2)(e)1., D-273). Each version
--   copies it, like every other flag.
-- * An Agenda Item may be an Owner questions item: the opportunity for Unit
--   Owners to ask questions of the Board (§ 718.112(2)(c), D-274).
-- * Both are a condominium's only. The check is at insert and update, so an item
--   saved under one chapter stays as it is if staff later correct the chapter
--   (D-260).
-- * A condominium keeps an affidavit for any Notice whose notice needs one, Board
--   Meetings included (§ 718.112(2)(c)1., (2)(d)4., (2)(e)1.). Each is Published
--   under Affidavits as it is uploaded (D-275), and the affidavit row names the
--   Association document it was Published as. A Chapter 720 affidavit is still a
--   Members' Meeting's only, and never Published (D-092).

------------------------------------------------------------------------------
-- The Proposed annual budget flag (D-273)
------------------------------------------------------------------------------

alter table public.agenda_item add column proposed_budget boolean not null default false;
alter table public.notice_version_agenda_item add column proposed_budget boolean not null default false;

grant update (proposed_budget) on public.agenda_item to hoa_app;

------------------------------------------------------------------------------
-- The flag and the Owner questions kind are a condominium's
------------------------------------------------------------------------------

create function public.agenda_item_condominium_only() returns trigger
  language plpgsql
  set search_path = ''
as $$
declare
  v_chapter text;
begin
  if not new.proposed_budget and new.kind <> 'owner_questions' then
    return new;
  end if;
  select governing_chapter into v_chapter from public.association where id = new.association_id;
  -- An Association out of scope is not visible here: row security refuses the row.
  if v_chapter is not null and v_chapter <> '718' then
    raise exception 'The Proposed annual budget flag and the Owner questions item are a condominium''s.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger agenda_item_condominium_only
  before insert or update of proposed_budget, kind on public.agenda_item
  for each row execute function public.agenda_item_condominium_only();

------------------------------------------------------------------------------
-- A condominium's affidavits (D-264, D-275)
------------------------------------------------------------------------------

alter table public.notice_affidavit
  add column association_document_id uuid,
  add constraint notice_affidavit_published_as
    foreign key (association_id, association_document_id) references public.association_document (association_id, id);

create or replace function public.notice_affidavit_for_a_members_meeting() returns trigger
  language plpgsql
  set search_path = ''
as $$
declare
  v_chapter text;
  v_meeting_type public.meeting_type;
begin
  select a.governing_chapter, n.meeting_type into v_chapter, v_meeting_type
    from public.notice n
    join public.association a on a.id = n.association_id
    where n.id = new.notice_id;
  if v_chapter = '718' then
    -- § 718.111(12)(g)2.r: every affidavit Chapter 718 requires is posted.
    if new.association_document_id is null then
      raise exception 'A condominium''s affidavit is Published under Affidavits.' using errcode = '23514';
    end if;
  elsif v_meeting_type is distinct from 'members_meeting' then
    raise exception 'Only a Members'' Meeting Notice has an affidavit.' using errcode = '23514';
  elsif new.association_document_id is not null then
    raise exception 'A Chapter 720 affidavit is never Published.' using errcode = '23514';
  end if;
  return new;
end;
$$;
