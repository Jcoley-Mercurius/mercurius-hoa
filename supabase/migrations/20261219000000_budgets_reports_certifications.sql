-- Budgets, financial reports and director certifications (D-093, D-094, D-097,
-- D-098; L-26, L-27).
--
-- * Each fiscal year's budget or financial report is its own document, not a
--   version: the document records its fiscal year, and Replace still corrects a
--   year's file. A budget may be marked proposed: owners see it as "Proposed
--   <year>" until that year's adopted budget is posted. One adopted budget, one
--   proposed budget and one financial report per fiscal year.
-- * Director certifications (i) hold one entry per director: the name and the
--   date the director was elected or appointed. Each certificate is a document
--   in section i filed under its entry, either the education certificate
--   (§ 720.3033(1)(a), valid for up to 4 years) or an annual continuing-education
--   certificate (L-27). An entry with no education certificate is pending. A
--   director who leaves is marked "no longer serving" with a date; their
--   certificates leave the Owner Area and stay here. This isn't a Board roster:
--   the authorising director stays typed (D-010).
-- * Adding an amendment, an adopted budget or a financial report creates a
--   copy-or-notice duty on the Workspace checklist (§ 720.306(1)(b); § 720.303(6)(a),
--   (7)). The duty follows from the document itself; ticking it "done on <date>"
--   is an insert-only record. Posting in the Owner Area never meets it (L-26).

------------------------------------------------------------------------------
-- Director entries (D-093)
------------------------------------------------------------------------------

create table public.director_entry (
  id uuid primary key,
  association_id uuid not null references public.association (id),
  director_name text not null check (btrim(director_name) <> ''),
  -- The day the director was elected or appointed: the 90-day date counts from it.
  took_office_on date not null,
  took_office_by text not null check (took_office_by in ('elected', 'appointed')),
  created_at timestamptz not null,
  created_by_id uuid not null,
  created_by_name text not null check (btrim(created_by_name) <> ''),
  unique (association_id, id)
);

create table public.director_departure (
  -- A director leaves once; a returning director is a new entry.
  director_entry_id uuid primary key,
  association_id uuid not null,
  -- The last day the director served, on the Association's calendar.
  left_on date not null,
  recorded_at timestamptz not null,
  recorded_by_id uuid not null,
  recorded_by_name text not null check (btrim(recorded_by_name) <> ''),
  foreign key (association_id, director_entry_id) references public.director_entry (association_id, id)
);

------------------------------------------------------------------------------
-- A document's role: fiscal year, proposed budget, certificate (D-093, D-098)
------------------------------------------------------------------------------

create type public.director_certificate_kind as enum (
  'education',             -- § 720.3033(1)(a): within 90 days, valid for up to 4 years
  'continuing_education'   -- the annual continuing education (L-27)
);

alter table public.association_document
  add column fiscal_year integer check (fiscal_year between 1900 and 2200),
  add column proposed boolean not null default false,
  add column director_entry_id uuid,
  add column certificate_kind public.director_certificate_kind,
  add constraint association_document_proposed_budget check (not proposed or section = 'budgets'),
  add constraint association_document_certificate_whole check ((director_entry_id is null) = (certificate_kind is null)),
  add constraint association_document_director_entry_in_association
    foreign key (association_id, director_entry_id) references public.director_entry (association_id, id);

-- Each fiscal year has one adopted budget, one proposed budget and one financial report.
create unique index association_document_one_per_fiscal_year
  on public.association_document (association_id, section, fiscal_year, proposed)
  where fiscal_year is not null;

create index association_document_by_director_entry on public.association_document (association_id, director_entry_id)
  where director_entry_id is not null;

create function public.association_document_role_fits_section() returns trigger
  language plpgsql
as $$
begin
  if new.section in ('budgets', 'financial_reports') and new.fiscal_year is null then
    raise exception 'A budget or financial report is for a fiscal year.' using errcode = '23514';
  end if;
  if new.section not in ('budgets', 'financial_reports') and new.fiscal_year is not null then
    raise exception 'Only a budget or financial report has a fiscal year.' using errcode = '23514';
  end if;
  if new.section = 'director_certifications' and new.director_entry_id is null then
    raise exception 'A director certificate is filed under its director''s entry.' using errcode = '23514';
  end if;
  if new.section <> 'director_certifications' and new.director_entry_id is not null then
    raise exception 'Only a director certificate has a director''s entry.' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger association_document_role_fits_section
  before insert on public.association_document
  for each row execute function public.association_document_role_fits_section();

------------------------------------------------------------------------------
-- Copy-or-notice duties ticked done (D-097)
------------------------------------------------------------------------------

create table public.copy_or_notice_done (
  -- The amendment, adopted budget or financial report whose duty this meets. Ticked once.
  document_id uuid primary key,
  association_id uuid not null,
  -- When the copies or notice went to members, on the Association's calendar.
  done_on date not null,
  recorded_at timestamptz not null,
  recorded_by_id uuid not null,
  recorded_by_name text not null check (btrim(recorded_by_name) <> ''),
  foreign key (association_id, document_id) references public.association_document (association_id, id)
);

create function public.copy_or_notice_done_has_a_duty() returns trigger
  language plpgsql
as $$
declare
  document public.association_document;
begin
  select * into document from public.association_document
    where id = new.document_id and association_id = new.association_id;
  if not (
    document.amends_document_id is not null
    or (document.section = 'budgets' and not document.proposed)
    or document.section = 'financial_reports'
  ) then
    raise exception 'Only an amendment, an adopted budget or a financial report has a copy-or-notice duty.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger copy_or_notice_done_has_a_duty
  before insert on public.copy_or_notice_done
  for each row execute function public.copy_or_notice_done_has_a_duty();

------------------------------------------------------------------------------
-- Scope and grants: every table here is insert-only (D-122).
------------------------------------------------------------------------------

alter table public.director_entry enable row level security;
alter table public.director_departure enable row level security;
alter table public.copy_or_notice_done enable row level security;

create policy director_entry_in_scope on public.director_entry
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());
create policy director_departure_in_scope on public.director_departure
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());
create policy copy_or_notice_done_in_scope on public.copy_or_notice_done
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.director_entry to hoa_app;
grant select, insert on public.director_departure to hoa_app;
grant select, insert on public.copy_or_notice_done to hoa_app;

revoke update, delete, truncate on public.director_entry from hoa_app;
revoke update, delete, truncate on public.director_departure from hoa_app;
revoke update, delete, truncate on public.copy_or_notice_done from hoa_app;
revoke all on public.director_entry from anon, authenticated, service_role;
revoke all on public.director_departure from anon, authenticated, service_role;
revoke all on public.copy_or_notice_done from anon, authenticated, service_role;
