-- A condominium's launch checklist lines (D-269), both product choices:
--
-- * division_account: "Website address entered in the association's online
--   account with the Division" (§ 718.501(2)(d), (3)(a)7.).
-- * notice_location_rule: "Board rule designates where notices are posted on
--   the condominium property, and the website posting procedure"
--   (§ 718.112(2)(c)2.).
--
-- Each is ticked as the contracts line (L1) is (D-182): by any Manager, before
-- or after launch, once, and never undone. Neither blocks a launch. A Chapter
-- 720 Association has neither.

create table public.launch_condominium_line_ticked (
  association_id uuid not null references public.association (id),
  line text not null check (line in ('division_account', 'notice_location_rule')),
  recorded_at timestamptz not null,
  recorded_by_id uuid not null,
  recorded_by_name text not null check (btrim(recorded_by_name) <> ''),
  primary key (association_id, line)
);

-- Insert-only (D-122).
alter table public.launch_condominium_line_ticked enable row level security;

create policy launch_condominium_line_ticked_in_scope on public.launch_condominium_line_ticked
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.launch_condominium_line_ticked to hoa_app;
revoke update, delete, truncate on public.launch_condominium_line_ticked from hoa_app;
revoke all on public.launch_condominium_line_ticked from anon, authenticated, service_role;

-- Read-only once the Association has left (D-073).
create policy launch_condominium_line_ticked_not_read_only_insert on public.launch_condominium_line_ticked
  as restrictive for insert to hoa_app
  with check (not public.association_read_only(association_id));
create policy launch_condominium_line_ticked_not_read_only_update on public.launch_condominium_line_ticked
  as restrictive for update to hoa_app
  using (not public.association_read_only(association_id))
  with check (not public.association_read_only(association_id));

-- A condominium's lines only (D-269).
create function public.launch_condominium_line_condominium_only() returns trigger
  language plpgsql
  set search_path = ''
as $$
declare
  v_chapter text;
begin
  select governing_chapter into v_chapter from public.association where id = new.association_id;
  -- An Association out of scope is not visible here: row security refuses the row.
  if v_chapter is not null and v_chapter <> '718' then
    raise exception 'The Division online account and notice-location lines are a condominium''s.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger launch_condominium_line_condominium_only
  before insert on public.launch_condominium_line_ticked
  for each row execute function public.launch_condominium_line_condominium_only();
