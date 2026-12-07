-- The notice duty checklist (D-079, D-135, D-139 N3–N4; L-5, L-14, L-15).
--
-- * After Publish, a Notice lists the duties its Association still does outside
--   the app: physical posting or mailing, the hyperlinked e-mail, the 14-day
--   mailing and posting, a Members' Meeting's actual notice, or the bylaws' own
--   rule, and the signed affidavit. Which lines a Notice has is worked out from
--   its latest version and the notice settings when the page is read (D-131), so
--   no line is stored.
-- * What is stored is what the Manager records against a line: done on a date,
--   or, once its due time has passed, Not done with a reason. A line is closed
--   once, insert-only. A record is a record, never evidence, and never blocks
--   anything.
-- * The affidavit line is met by uploading the affidavit, so it is never ticked
--   done; it can only be closed as Not done.

create type public.notice_duty as enum (
  'board_posting',
  'hyperlinked_email',
  'fourteen_day',
  'bylaws_rule',
  'actual_notice',
  'affidavit'
);

create table public.notice_duty_record (
  association_id uuid not null,
  notice_id uuid not null,
  duty public.notice_duty not null,
  -- When the Manager says it was done, on the Association's calendar; null for Not done.
  done_on date,
  -- Why it wasn't done (D-135); null for done.
  not_done_reason text check (btrim(not_done_reason) <> ''),
  -- The Notice version that was current when this was recorded.
  notice_version smallint not null check (notice_version > 0),
  recorded_at timestamptz not null,
  recorded_by_id uuid not null,
  recorded_by_name text not null check (btrim(recorded_by_name) <> ''),

  primary key (notice_id, duty),
  foreign key (association_id, notice_id) references public.notice (association_id, id),
  constraint done_or_not_done check ((done_on is null) <> (not_done_reason is null)),
  constraint affidavit_is_uploaded_not_ticked check (duty <> 'affidavit' or done_on is null)
);

-- A line exists only once its Notice is Published.
create function public.notice_duty_record_for_a_published_notice() returns trigger
  language plpgsql
as $$
begin
  if not exists (
    select 1 from public.notice_version
    where notice_id = new.notice_id and association_id = new.association_id and version = new.notice_version
  ) then
    raise exception 'A notice duty is recorded against a published version of its Notice.' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger notice_duty_record_for_a_published_notice
  before insert on public.notice_duty_record
  for each row execute function public.notice_duty_record_for_a_published_notice();

alter table public.notice_duty_record enable row level security;

create policy notice_duty_record_in_scope on public.notice_duty_record
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.notice_duty_record to hoa_app;
revoke update, delete, truncate on public.notice_duty_record from hoa_app;
revoke all on public.notice_duty_record from anon, authenticated, service_role;
