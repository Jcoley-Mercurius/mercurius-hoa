-- Actions on Reminders (D-133 to D-135).
--
-- * Reminders themselves are never stored: they are worked out from the
--   Association's records whenever a page is read (D-131, D-133). Only what a
--   Manager does about one is kept, here.
-- * "Opened": a Manager opened a record while an event Reminder on it was open.
--   Any later event on that record raises the Reminder again (D-135).
-- * "No action needed": a Manager's reason for leaving a judgement-call
--   Reminder, keyed by the Reminder it answers. The app allows it only on the
--   catalogue's judgement calls (D-135, D-139).
-- * "Not done" is not here: it closes a checklist line, so it is kept on the
--   line's own record (notice duties, copy-or-notice duties).
-- * Insert-only (D-122), and read-only once the Association has left (D-073).

create type public.reminder_action_kind as enum ('opened', 'no_action_needed');

create table public.reminder_action (
  id uuid primary key,
  association_id uuid not null references public.association (id),
  recorded_at timestamptz not null,
  kind public.reminder_action_kind not null,
  -- The Reminder it answers, as the Reminders module names it, such as
  -- "B3:<Bid Request id>". An "opened" action names the record instead, such as
  -- "bid_request:<id>", since opening clears every event Reminder on it.
  subject text not null check (btrim(subject) <> ''),
  -- The Manager who acted, named as in the audit log.
  recorded_by_id uuid not null,
  recorded_by_name text not null check (btrim(recorded_by_name) <> ''),
  reason text check (btrim(reason) <> ''),

  constraint no_action_needed_has_reason check ((kind = 'no_action_needed') = (reason is not null))
);

create index reminder_action_by_subject on public.reminder_action (association_id, subject, recorded_at);

alter table public.reminder_action enable row level security;

create policy reminder_action_in_scope on public.reminder_action
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.reminder_action to hoa_app;
revoke update, delete, truncate on public.reminder_action from hoa_app;
revoke all on public.reminder_action from anon, authenticated, service_role;

create policy reminder_action_not_read_only_insert on public.reminder_action
  as restrictive for insert to hoa_app
  with check (not public.association_read_only(association_id));
create policy reminder_action_not_read_only_update on public.reminder_action
  as restrictive for update to hoa_app
  using (not public.association_read_only(association_id))
  with check (not public.association_read_only(association_id));
