-- Sending a Board Packet: PDF downloads and share links (D-055, D-082, D-122, D-127).
--
-- * A Manager sends a frozen Board Packet version by downloading its PDF, by a
--   share link, or both. Each download and each link records when, how and by
--   whom; a version with either has been sent.
-- * A share link opens one version read-only at app.<HOA domain>/p/<token>. The
--   128-bit token is kept only as its SHA-256 hash, so the link can be shown
--   once and never again. It opens until the end of its last day in the
--   Association's time zone, unless a Manager turns it off first.
-- * Each open is a row holding only the link and the time: no IP address,
--   device or anything else about who opened it (D-127).
-- * Everything here is insert-only: turning a link off is a row of its own.

create type public.share_link_expiry as enum ('meeting_date', 'seven_days_after', 'thirty_days_after');

create table public.board_packet_download (
  id uuid primary key,
  association_id uuid not null,
  board_packet_version_id uuid not null,
  downloaded_at timestamptz not null,
  downloader_id uuid not null,
  downloader_name text not null check (btrim(downloader_name) <> ''),

  foreign key (association_id, board_packet_version_id) references public.board_packet_version (association_id, id)
);

create index board_packet_download_by_version on public.board_packet_download (association_id, board_packet_version_id);

create table public.board_packet_share_link (
  id uuid primary key,
  association_id uuid not null,
  board_packet_version_id uuid not null,
  -- SHA-256 of the token, hex. The token itself is never stored.
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  expiry public.share_link_expiry not null,
  -- The last day the link opens, in the Association's time zone.
  expires_on date not null,
  created_at timestamptz not null,
  creator_id uuid not null,
  creator_name text not null check (btrim(creator_name) <> ''),

  unique (association_id, id),
  foreign key (association_id, board_packet_version_id) references public.board_packet_version (association_id, id)
);

create index board_packet_share_link_by_version on public.board_packet_share_link (association_id, board_packet_version_id);

create table public.board_packet_share_link_off (
  share_link_id uuid primary key,
  association_id uuid not null,
  turned_off_at timestamptz not null,
  turned_off_by_id uuid not null,
  turned_off_by_name text not null check (btrim(turned_off_by_name) <> ''),

  foreign key (association_id, share_link_id) references public.board_packet_share_link (association_id, id)
);

create table public.board_packet_share_open (
  id uuid primary key default gen_random_uuid(),
  association_id uuid not null,
  share_link_id uuid not null,
  opened_at timestamptz not null,

  foreign key (association_id, share_link_id) references public.board_packet_share_link (association_id, id)
);

create index board_packet_share_open_by_link on public.board_packet_share_open (association_id, share_link_id);

-- The viewer has no login and no Association: the token's hash names the
-- Association, and the rest is read in its scope.
create function public.association_id_for_share_link(p_token_hash text) returns uuid
  language sql stable
  security definer
  set search_path = ''
as $$
  select association_id from public.board_packet_share_link where token_hash = p_token_hash
$$;

revoke all on function public.association_id_for_share_link(text) from public;
grant execute on function public.association_id_for_share_link(text) to hoa_app;

------------------------------------------------------------------------------
-- Scope and grants: insert-only (D-122)
------------------------------------------------------------------------------

alter table public.board_packet_download enable row level security;
alter table public.board_packet_share_link enable row level security;
alter table public.board_packet_share_link_off enable row level security;
alter table public.board_packet_share_open enable row level security;

create policy board_packet_download_in_scope on public.board_packet_download
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

create policy board_packet_share_link_in_scope on public.board_packet_share_link
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

create policy board_packet_share_link_off_in_scope on public.board_packet_share_link_off
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

create policy board_packet_share_open_in_scope on public.board_packet_share_open
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on
  public.board_packet_download,
  public.board_packet_share_link,
  public.board_packet_share_link_off,
  public.board_packet_share_open
  to hoa_app;
revoke update, delete, truncate on
  public.board_packet_download,
  public.board_packet_share_link,
  public.board_packet_share_link_off,
  public.board_packet_share_open
  from hoa_app;
revoke all on
  public.board_packet_download,
  public.board_packet_share_link,
  public.board_packet_share_link_off,
  public.board_packet_share_open
  from anon, authenticated, service_role;
