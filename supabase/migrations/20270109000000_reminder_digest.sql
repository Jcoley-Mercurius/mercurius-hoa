-- The weekday digest e-mail (D-137, D-138).
--
-- * One e-mail per Manager per Association at 7:00 a.m. Monday to Friday in the
--   Association's time zone, only when a Reminder is new, became due within 7
--   days or became overdue since the last digest. On by default, switchable per
--   Association; never for a demo, and not before launch.
-- * Reminders are never stored (D-133), so each weekday's run keeps what it saw:
--   each open Reminder's key and group, nothing else. The next run compares
--   against it. One run per Association per day on its own calendar, which also
--   stops two overlapping jobs sending twice.
-- * The e-mail itself is kept like any other, in email_message (D-128).
-- * Insert-only (D-122), and read-only once the Association has left (D-073).

alter table public.association
  add column digest_email boolean not null default true;

grant update (digest_email) on public.association to hoa_app;

create table public.reminder_digest_run (
  id uuid primary key default gen_random_uuid(),
  association_id uuid not null references public.association (id),
  -- The weekday this run was for, on the Association's calendar.
  local_date date not null,
  ran_at timestamptz not null,
  -- The open Reminders it saw: key → group ("overdue", "due_soon" or "later").
  reminders jsonb not null check (jsonb_typeof(reminders) = 'object'),
  -- How many Managers it e-mailed; 0 when nothing had changed.
  emailed integer not null check (emailed >= 0),

  unique (association_id, local_date)
);

create index reminder_digest_run_latest on public.reminder_digest_run (association_id, local_date desc);

alter table public.reminder_digest_run enable row level security;

create policy reminder_digest_run_in_scope on public.reminder_digest_run
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.reminder_digest_run to hoa_app;
revoke update, delete, truncate on public.reminder_digest_run from hoa_app;
revoke all on public.reminder_digest_run from anon, authenticated, service_role;

create policy reminder_digest_run_not_read_only_insert on public.reminder_digest_run
  as restrictive for insert to hoa_app
  with check (not public.association_read_only(association_id));
create policy reminder_digest_run_not_read_only_update on public.reminder_digest_run
  as restrictive for update to hoa_app
  using (not public.association_read_only(association_id))
  with check (not public.association_read_only(association_id));

-- The Associations the scheduled job looks at, across row-level security: not a
-- demo, the digest on, launched at least once (digests start at the first
-- launch), and not left. Only the id, time zone and first launch: the job reads
-- everything else inside each Association's own scope. Given an Association,
-- only that one, if it qualifies.
create function public.reminder_digest_associations(p_only uuid default null)
  returns table (association_id uuid, time_zone text, first_launched_at timestamptz)
  language sql stable
  security definer
  set search_path = ''
as $$
  select a.id, a.time_zone, min(e.occurred_at)
  from public.association a
  join public.site_status_event e on e.association_id = a.id and e.change = 'launched'
  where not a.demo
    and a.digest_email
    and not exists (select 1 from public.association_departure d where d.association_id = a.id)
    and (p_only is null or a.id = p_only)
  group by a.id, a.time_zone
$$;

revoke all on function public.reminder_digest_associations(uuid) from public;
grant execute on function public.reminder_digest_associations(uuid) to hoa_app;
