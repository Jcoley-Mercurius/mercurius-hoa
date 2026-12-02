-- The rest of the Association record and the homepage photo (D-066, D-069, D-079,
-- D-089, D-094), and the core of the file store (D-123).
--
-- * Stored files are insert-only, like every versioned record (D-122). Each kept
--   upload gets a new key; replacing the homepage photo points at a new file and
--   the old one stays.
-- * Files live in private Storage buckets that only server code reaches, with the
--   service key. The browser's only contact is a one-time signed upload address
--   into quarantine (D-120, D-123).

------------------------------------------------------------------------------
-- Notice settings (D-069, D-079)
------------------------------------------------------------------------------

-- D-069's flag is whether the bylaws set their own Members' Meeting notice rule
-- (L-15). D-079 adds a separate one for Board Meetings, so name each for its meeting.
alter table public.association
  rename column bylaws_set_own_notice_rule to members_meeting_bylaws_own_rule;

alter table public.association
  add column board_meeting_bylaws_own_rule boolean not null default false,
  -- The bylaws' Board Meeting notice rule in brief. It replaces the statutory
  -- lines on the notice checklist, so it is required while the flag is on.
  add column board_meeting_bylaws_rule_summary text
    check (btrim(board_meeting_bylaws_rule_summary) <> ''),
  add constraint board_meeting_bylaws_rule_summarised
    check (not board_meeting_bylaws_own_rule or board_meeting_bylaws_rule_summary is not null);

------------------------------------------------------------------------------
-- The bylaws' financial-report date (D-094; § 720.303(7))
------------------------------------------------------------------------------

-- "Within 90 days after the end of the fiscal year, or annually on the date
-- provided in the bylaws": an annual month and day, or neither for the 90 days.
-- February 29 is refused, since most years have none.
alter table public.association
  add column financial_report_bylaws_month smallint
    check (financial_report_bylaws_month between 1 and 12),
  add column financial_report_bylaws_day smallint
    check (financial_report_bylaws_day between 1 and 31),
  add constraint financial_report_bylaws_date_whole
    check ((financial_report_bylaws_month is null) = (financial_report_bylaws_day is null)),
  add constraint financial_report_bylaws_date_exists
    check (
      financial_report_bylaws_day <=
        case financial_report_bylaws_month when 2 then 28 when 4 then 30 when 6 then 30 when 9 then 30 when 11 then 30 else 31 end
    );

------------------------------------------------------------------------------
-- Stored files (D-123)
------------------------------------------------------------------------------

create table public.stored_file (
  id uuid primary key,
  association_id uuid not null references public.association (id),
  -- Its key in the records bucket. Never reused: each kept upload gets a new one.
  storage_key text not null unique check (btrim(storage_key) <> ''),
  -- The type the server found in the file's own bytes, not the type the browser claimed.
  content_type text not null check (btrim(content_type) <> ''),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 52428800),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  stored_at timestamptz not null,
  -- Lets other tables require that a file belongs to the same Association.
  unique (association_id, id)
);

alter table public.stored_file enable row level security;

create policy stored_file_in_scope on public.stored_file
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

-- Insert-only.
grant select, insert on public.stored_file to hoa_app;

------------------------------------------------------------------------------
-- The homepage photo (D-066)
------------------------------------------------------------------------------

alter table public.association
  add column homepage_photo_file_id uuid,
  -- What a screen reader says in place of the photo.
  add column homepage_photo_alt_text text check (btrim(homepage_photo_alt_text) <> ''),
  add constraint homepage_photo_is_own_file
    foreign key (id, homepage_photo_file_id) references public.stored_file (association_id, id),
  add constraint homepage_photo_described
    check ((homepage_photo_file_id is null) = (homepage_photo_alt_text is null));

grant update (
  board_meeting_bylaws_own_rule, board_meeting_bylaws_rule_summary,
  financial_report_bylaws_month, financial_report_bylaws_day,
  homepage_photo_file_id, homepage_photo_alt_text
) on public.association to hoa_app;

------------------------------------------------------------------------------
-- Storage buckets (D-123)
------------------------------------------------------------------------------

-- Uploads land in quarantine; the server checks each and moves it into records.
-- Both are private: no policy lets the API roles read or write them, so only the
-- service key (server code) and one-time signed upload addresses reach them.
-- Plain Postgres has no storage schema (ADR-0003), so this is skipped there.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit)
    values ('quarantine', 'quarantine', false, 52428800),
           ('records', 'records', false, 52428800)
    on conflict (id) do nothing;
  end if;
end
$$;

------------------------------------------------------------------------------
-- As in the foundation: nothing here grants DELETE or TRUNCATE.
------------------------------------------------------------------------------

revoke delete, truncate on public.stored_file from hoa_app;
revoke all on public.stored_file from anon, authenticated, service_role;
