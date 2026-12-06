-- Board Packets (D-054, D-055, D-129, D-160, L-21).
--
-- * A Board Packet covers a whole Board Meeting: it is produced from the
--   meeting's Notice as published, so each version names the published Notice
--   version whose agenda it prints. A Members' Meeting has no Board Packet.
-- * Every version produced is frozen and kept as a file: insert-only rows over
--   stored files, which are themselves never overwritten or deleted.
-- * The packet is for directors only and is never Published (L-21), so nothing
--   here reaches the Owner Area or the Public Site.

create table public.board_packet_version (
  id uuid primary key,
  association_id uuid not null,
  notice_id uuid not null,
  version integer not null check (version > 0),
  -- The published Notice version whose agenda the packet prints.
  notice_version_id uuid not null,
  -- The PDF as produced: frozen, and downloaded unchanged.
  file_id uuid not null,
  page_count integer not null check (page_count > 0),
  produced_at timestamptz not null,
  producer_id uuid not null,
  producer_name text not null check (btrim(producer_name) <> ''),

  unique (notice_id, version),
  unique (association_id, id),
  foreign key (association_id, notice_id) references public.notice (association_id, id),
  foreign key (association_id, notice_version_id) references public.notice_version (association_id, id),
  foreign key (association_id, file_id) references public.stored_file (association_id, id)
);

create index board_packet_version_by_notice on public.board_packet_version (association_id, notice_id, version desc);

-- A packet belongs to a Board Meeting, and prints a published version of that same Notice.
create function public.board_packet_version_fits_its_notice() returns trigger
  language plpgsql
as $$
begin
  if not exists (
    select 1 from public.notice_version
    where id = new.notice_version_id and notice_id = new.notice_id and meeting_type = 'board_meeting'
  ) then
    raise exception 'A Board Packet prints a published version of its own Board Meeting Notice.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger board_packet_version_fits_its_notice
  before insert on public.board_packet_version
  for each row execute function public.board_packet_version_fits_its_notice();

------------------------------------------------------------------------------
-- Scope and grants: insert-only (D-055, D-122)
------------------------------------------------------------------------------

alter table public.board_packet_version enable row level security;

create policy board_packet_version_in_scope on public.board_packet_version
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.board_packet_version to hoa_app;
revoke update, delete, truncate on public.board_packet_version from hoa_app;
revoke all on public.board_packet_version from anon, authenticated, service_role;
