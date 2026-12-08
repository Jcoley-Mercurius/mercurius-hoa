-- The launch checklist (D-071, D-099, D-139, D-147).
--
-- * L1, "Current contracts entered (including the management agreement)", is a
--   line the Manager ticks (D-099, D-139). It never blocks launch, may be ticked
--   before or after launch, and is ticked once: a tick is never undone.
-- * The launch itself, its authorising director and the Previous website stay
--   on site_status_event (foundation).

create table public.launch_contracts_ticked (
  association_id uuid primary key references public.association (id),
  recorded_at timestamptz not null,
  recorded_by_id uuid not null,
  recorded_by_name text not null check (btrim(recorded_by_name) <> '')
);

-- Insert-only (D-122).
alter table public.launch_contracts_ticked enable row level security;

create policy launch_contracts_ticked_in_scope on public.launch_contracts_ticked
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.launch_contracts_ticked to hoa_app;
revoke update, delete, truncate on public.launch_contracts_ticked from hoa_app;
revoke all on public.launch_contracts_ticked from anon, authenticated, service_role;

-- Read-only once the Association has left (D-073).
create policy launch_contracts_ticked_not_read_only_insert on public.launch_contracts_ticked
  as restrictive for insert to hoa_app
  with check (not public.association_read_only(association_id));
create policy launch_contracts_ticked_not_read_only_update on public.launch_contracts_ticked
  as restrictive for update to hoa_app
  using (not public.association_read_only(association_id))
  with check (not public.association_read_only(association_id));
