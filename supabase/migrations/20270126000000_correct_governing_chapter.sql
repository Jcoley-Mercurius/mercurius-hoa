-- Correcting an Association's governing chapter (D-258, D-260).
--
-- * Only Mercurius Staff change the chapter, before or after launch, from the
--   Staff Console, with a reason. The change writes its Mercurius activity entry
--   in the same transaction (D-114, D-121).
-- * "Contains timeshare units" means something only for a condominium, so
--   correcting a condominium to Chapter 720 clears it, and the entry says so.
-- * Nothing else changes. Every document, version and publish record stays, and
--   so does every Notice, affidavit, Bid Summary and launch-line tick (D-089).
--   Everything that follows the chapter reads it from the Association, so the
--   deadlines, Reminders, retention dates, note, competitive-bid figure and copy
--   follow the new chapter at once.
-- * A document filed in a section the new chapter's catalog doesn't have keeps
--   it, and is still shown to owners under that heading, until a Manager re-files
--   it into a section of the catalog. Re-filing changes only the document's
--   section: its versions, publications and removals stay as they are. It goes
--   only from a section outside the catalog into one inside it that takes an
--   ordinary document: not a budget, financial report, director certification,
--   insurance policy, retention rules or section e (Contracts and bids), whose
--   documents carry facts an ordinary one doesn't. A meeting recording stays
--   where a recording can go (Recordings or Other documents).

------------------------------------------------------------------------------
-- Staff correct the chapter
------------------------------------------------------------------------------

create function staff_console.change_governing_chapter(
  p_staff_id uuid,
  p_now timestamptz,
  p_association_id uuid,
  p_governing_chapter text,
  p_reason text
) returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text := staff_console.acting_staff_name(p_staff_id);
  v_reason text := btrim(coalesce(p_reason, ''));
  v_old public.association;
begin
  perform staff_console.refuse_if_left(p_association_id);
  if v_reason = '' or length(v_reason) > 500 then
    raise exception 'A change of governing chapter needs a reason of up to 500 characters' using errcode = 'check_violation';
  end if;
  select * into v_old from public.association a where a.id = p_association_id for update;
  if v_old.governing_chapter = p_governing_chapter then
    raise exception 'Chapter % already governs the Association', p_governing_chapter using errcode = 'check_violation';
  end if;

  update public.association
  set governing_chapter = p_governing_chapter,
      contains_timeshare_units = contains_timeshare_units and p_governing_chapter = '718'
  where id = p_association_id;

  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values (
    p_association_id, p_now, 'staff', p_staff_id, v_staff_name, 'association.change_chapter',
    jsonb_build_object(
      'from', v_old.governing_chapter,
      'to', p_governing_chapter,
      'reason', v_reason,
      'timeshareCleared', v_old.contains_timeshare_units and p_governing_chapter <> '718'
    )
  );
end
$$;

revoke all on function staff_console.change_governing_chapter(uuid, timestamptz, uuid, text, text) from public;
grant execute on function staff_console.change_governing_chapter(uuid, timestamptz, uuid, text, text) to hoa_staff;

------------------------------------------------------------------------------
-- Managers re-file a document the catalog doesn't have a section for
------------------------------------------------------------------------------

grant update (section) on public.association_document to hoa_app;

create function public.section_takes_refiling(p_section public.association_document_section)
  returns boolean
  language sql
  immutable
  set search_path = ''
as $$
  select p_section not in (
    'budgets', 'financial_reports', 'director_certifications', 'insurance', 'retention_rules', 'contracts_and_bids')
$$;

create function public.association_document_refiled_into_catalog() returns trigger
  language plpgsql
  set search_path = ''
as $$
declare
  v_chapter text;
begin
  if new.section = old.section then
    return new;
  end if;
  select governing_chapter into v_chapter from public.association where id = new.association_id;
  if public.section_in_catalog(v_chapter, old.section) then
    raise exception 'Only a document filed outside the Association''s document catalog is re-filed.' using errcode = '23514';
  end if;
  if not public.section_in_catalog(v_chapter, new.section) or not public.section_takes_refiling(new.section) then
    raise exception 'A document is re-filed into a section of the catalog that takes an ordinary document.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger association_document_refiled_into_catalog
  before update of section on public.association_document
  for each row execute function public.association_document_refiled_into_catalog();
