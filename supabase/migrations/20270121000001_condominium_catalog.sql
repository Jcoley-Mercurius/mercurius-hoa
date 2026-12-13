-- Each governing chapter has its own document catalog (D-249, D-266).
--
-- * Chapter 720: § 720.303(4)(b)1.a–k, the records retention rules ((4)(c)) and
--   other documents, as before.
-- * Chapter 718: § 718.111(12)(g)2.a–l and o–r, with the "Bid summaries (other
--   bids)" upload slot in g (D-262), and other documents. Notices (m and n) stay
--   on the Notices Page. A condominium has no insurance or retention rules
--   section: § 718.111(12)(g)2. lists neither.
-- * A new document goes only into a section of its Association's catalog. The
--   check is at insert, so a document filed under one chapter stays where it is
--   if staff later correct the chapter (D-260); re-filing it is #156.
-- * Having nothing to post: Chapter 720 confirms "None as of <date>" for the
--   rules, j and k (D-094), as before. A condominium answers "None exists" or
--   "Not applicable", always with a reason, and only for k, l, o, p and q
--   (D-266).

create function public.section_in_catalog(p_chapter text, p_section public.association_document_section)
  returns boolean
  language sql
  immutable
  set search_path = ''
as $$
  select case p_chapter
    when '720' then p_section in (
      'articles', 'bylaws', 'declaration', 'rules', 'contracts_and_bids', 'budgets', 'financial_reports',
      'insurance', 'director_certifications', 'director_officer_contracts', 'conflict_documents',
      'retention_rules', 'other_documents')
    when '718' then p_section in (
      'declaration', 'bylaws', 'articles', 'rules', 'minutes', 'recordings', 'contracts_and_bids',
      'other_bid_summaries', 'budgets', 'financial_reports', 'director_certifications',
      'director_officer_contracts', 'conflict_documents', 'inspection_reports', 'reserve_study',
      'building_permits', 'affidavits', 'other_documents')
    else false
  end
$$;

------------------------------------------------------------------------------
-- A new document goes into a section of its Association's catalog
------------------------------------------------------------------------------

create function public.association_document_section_in_catalog() returns trigger
  language plpgsql
  set search_path = ''
as $$
declare
  v_chapter text;
begin
  select governing_chapter into v_chapter from public.association where id = new.association_id;
  -- An Association out of scope is not visible here: row security refuses the row.
  if v_chapter is not null and not public.section_in_catalog(v_chapter, new.section) then
    raise exception 'That section isn''t in the Association''s document catalog.' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger association_document_section_in_catalog
  before insert on public.association_document
  for each row execute function public.association_document_section_in_catalog();

------------------------------------------------------------------------------
-- "None exists" or "Not applicable", with a reason
------------------------------------------------------------------------------

-- Every confirmation made so far is a Chapter 720 "None as of", hence the
-- default; the trigger below keeps a condominium from taking it.
alter table public.association_document_none
  add column answer text not null default 'none_as_of'
    check (answer in ('none_as_of', 'none_exists', 'not_applicable')),
  add column reason text
    check (reason is null or (btrim(reason) <> '' and length(reason) <= 500)),
  drop constraint association_document_none_section_check,
  add constraint association_document_none_fits_section check (
    case answer
      when 'none_as_of' then reason is null and section in ('rules', 'director_officer_contracts', 'conflict_documents')
      else reason is not null and section in (
        'director_officer_contracts', 'conflict_documents', 'inspection_reports', 'reserve_study', 'building_permits')
    end
  );

create function public.association_document_none_fits_chapter() returns trigger
  language plpgsql
  set search_path = ''
as $$
declare
  v_chapter text;
begin
  select governing_chapter into v_chapter from public.association where id = new.association_id;
  if (v_chapter = '720') <> (new.answer = 'none_as_of') then
    raise exception 'A condominium answers "None exists" or "Not applicable" with a reason; a Chapter 720 Association confirms "None as of".'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger association_document_none_fits_chapter
  before insert on public.association_document_none
  for each row execute function public.association_document_none_fits_chapter();
