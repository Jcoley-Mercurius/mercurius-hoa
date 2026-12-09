-- Reminders for Association documents and launch (D-135, D-139, D-147).
--
-- * A copy-or-notice duty (C1–C3) is a checklist line: once its due date has
--   passed it can be closed as Not done with a reason, instead of ticked. The
--   record stays on the document as the honest account (D-135). It is closed
--   once, either way.
-- * L2, "Retire or redirect the previous website", is a checklist line for each
--   launch that recorded a previous website's address (D-147, D-181): ticked
--   done on a date, or, once its due date has passed, closed as Not done with a
--   reason. No action needed on it is a reminder_action, like any judgement call.
-- * Insert-only (D-122), and read-only once the Association has left (D-073).

-------------------------------------------------------------------------------
-- Copy-or-notice duties: Not done
-------------------------------------------------------------------------------

alter table public.copy_or_notice_done
  alter column done_on drop not null,
  add column not_done_reason text check (btrim(not_done_reason) <> ''),
  add constraint copy_or_notice_done_or_not_done check ((done_on is null) <> (not_done_reason is null));

-------------------------------------------------------------------------------
-- L2: the previous website retired or redirected
-------------------------------------------------------------------------------

create table public.previous_website_retired (
  -- The launch that recorded the previous website's address. One line per launch.
  site_status_event_id uuid primary key references public.site_status_event (id),
  association_id uuid not null references public.association (id),
  -- When the Manager says it was retired or redirected, on the Association's calendar; null for Not done.
  done_on date,
  -- Why it wasn't done (D-135); null for done.
  not_done_reason text check (btrim(not_done_reason) <> ''),
  recorded_at timestamptz not null,
  recorded_by_id uuid not null,
  recorded_by_name text not null check (btrim(recorded_by_name) <> ''),

  constraint done_or_not_done check ((done_on is null) <> (not_done_reason is null))
);

-- Only a launch of this Association that recorded an address has the line.
create function public.previous_website_retired_for_a_launch() returns trigger
  language plpgsql
as $$
begin
  if not exists (
    select 1 from public.site_status_event
    where id = new.site_status_event_id
      and association_id = new.association_id
      and change = 'launched'
      and previous_website is not null
      and previous_website <> 'none'
  ) then
    raise exception 'Only a launch that recorded a previous website''s address has it to retire.' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger previous_website_retired_for_a_launch
  before insert on public.previous_website_retired
  for each row execute function public.previous_website_retired_for_a_launch();

alter table public.previous_website_retired enable row level security;

create policy previous_website_retired_in_scope on public.previous_website_retired
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.previous_website_retired to hoa_app;
revoke update, delete, truncate on public.previous_website_retired from hoa_app;
revoke all on public.previous_website_retired from anon, authenticated, service_role;

create policy previous_website_retired_not_read_only_insert on public.previous_website_retired
  as restrictive for insert to hoa_app
  with check (not public.association_read_only(association_id));
create policy previous_website_retired_not_read_only_update on public.previous_website_retired
  as restrictive for update to hoa_app
  using (not public.association_read_only(association_id))
  with check (not public.association_read_only(association_id));
