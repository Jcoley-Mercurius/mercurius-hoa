-- A condominium's copy-or-notice duties (§ 718.111(13), § 718.110,
-- § 718.112(2)(e)–(f); D-283).
--
-- * Chapter 718 has no duty to send copies of an adopted amendment or budget,
--   so a condominium's only duty is the financial report's (C3).
-- * Its C3 is proved by "an affidavit executed by an officer or director". It is
--   ticked done only with the affidavit, filed under Affidavits ((g)2.r), which
--   the tick records. Closing it as Not done needs none.
-- * The rule is checked as a duty is ticked, under the chapter of that moment. A
--   duty ticked before staff corrected the chapter stays as it was (D-260).

alter table public.copy_or_notice_done
  add column affidavit_document_id uuid,
  add constraint copy_or_notice_done_affidavit_in_association
    foreign key (association_id, affidavit_document_id) references public.association_document (association_id, id),
  add constraint copy_or_notice_done_affidavit_only_when_done check (affidavit_document_id is null or done_on is not null);

create or replace function public.copy_or_notice_done_has_a_duty() returns trigger
  language plpgsql
as $$
declare
  document public.association_document;
  affidavit public.association_document;
  chapter text;
begin
  select * into document from public.association_document
    where id = new.document_id and association_id = new.association_id;
  select governing_chapter into chapter from public.association where id = new.association_id;
  if chapter = '718' then
    if document.section <> 'financial_reports' then
      raise exception 'A condominium''s only copy-or-notice duty is the financial report''s (§ 718.111(13)).'
        using errcode = '23514';
    end if;
    if new.done_on is not null and new.affidavit_document_id is null then
      raise exception 'A condominium''s financial report delivery is ticked done with its affidavit (§ 718.111(13)).'
        using errcode = '23514';
    end if;
  elsif not (
    document.amends_document_id is not null
    or (document.section = 'budgets' and not document.proposed)
    or document.section = 'financial_reports'
  ) then
    raise exception 'Only an amendment, an adopted budget or a financial report has a copy-or-notice duty.'
      using errcode = '23514';
  end if;
  if new.affidavit_document_id is not null then
    select * into affidavit from public.association_document
      where id = new.affidavit_document_id and association_id = new.association_id;
    if affidavit.section <> 'affidavits' then
      raise exception 'The delivery affidavit is filed under Affidavits.' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
