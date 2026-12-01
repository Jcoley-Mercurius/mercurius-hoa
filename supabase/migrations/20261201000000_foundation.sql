-- Foundation for every later ticket (D-120, D-122, ADR-0003).
--
-- * One app role, hoa_app, that server code switches to inside each transaction.
--   Row-level security keys on the per-transaction setting app.association_id,
--   a second wall behind the data module.
-- * No role used by the app can DELETE or TRUNCATE anything. Versioned records are
--   insert-only, and the audit log refuses UPDATE, DELETE and TRUNCATE outright.
-- * Plain Postgres only: Supabase's API roles get nothing on these tables.

------------------------------------------------------------------------------
-- Roles and default privileges
------------------------------------------------------------------------------

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'hoa_app') then
    create role hoa_app nologin;
  end if;
end
$$;

-- The migration user switches to hoa_app with SET LOCAL ROLE. In deployed
-- environments the connection's login role is granted hoa_app the same way.
grant hoa_app to postgres;

grant usage on schema public to hoa_app;

-- Supabase grants its API roles everything on new public tables by default.
-- The Data API is off (D-120), so take that away and grant each table by hand.
alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  revoke all on sequences from anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  revoke all on functions from anon, authenticated, service_role, public;

------------------------------------------------------------------------------
-- The Association scope
------------------------------------------------------------------------------

-- The Association the current transaction acts for, or null when none is set.
create function public.current_association_id() returns uuid
  language sql stable
  set search_path = ''
as $$
  select nullif(current_setting('app.association_id', true), '')::uuid
$$;

grant execute on function public.current_association_id() to hoa_app;

------------------------------------------------------------------------------
-- Association (D-063, D-065, D-066, D-069, D-072)
------------------------------------------------------------------------------

create table public.association (
  id uuid primary key,
  created_at timestamptz not null,

  -- Set by Mercurius Staff at setup.
  subdomain text not null unique
    check (subdomain ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'),
  demo boolean not null,

  -- The D-069 record, kept by the Manager.
  legal_name text not null check (btrim(legal_name) <> ''),
  display_name text check (btrim(display_name) <> ''),
  county text not null,
  time_zone text not null,
  fiscal_year_start_month smallint not null default 1
    check (fiscal_year_start_month between 1 and 12),
  declared_parcel_count integer check (declared_parcel_count >= 0),
  firm_name text check (btrim(firm_name) <> ''),
  firm_address text check (btrim(firm_address) <> ''),
  firm_phone text check (btrim(firm_phone) <> ''),
  firm_email text check (btrim(firm_email) <> ''),
  members_meeting_notice_days smallint not null default 14
    check (members_meeting_notice_days > 0),
  bylaws_set_own_notice_rule boolean not null default false,
  website_notice_rule_adopted_on date,
  longer_retention_years smallint check (longer_retention_years > 7),

  -- Homepage fields (D-066) beyond the name and firm contact above.
  homepage_description text check (btrim(homepage_description) <> '')
);

alter table public.association enable row level security;

create policy association_in_scope on public.association
  for all to hoa_app
  using (id = public.current_association_id())
  with check (id = public.current_association_id());

grant select, insert on public.association to hoa_app;
-- Subdomain, demo flag and creation time are not the Manager's to change.
grant update (
  legal_name, display_name, county, time_zone, fiscal_year_start_month,
  declared_parcel_count, firm_name, firm_address, firm_phone, firm_email,
  members_meeting_notice_days, bylaws_set_own_notice_rule, website_notice_rule_adopted_on,
  longer_retention_years, homepage_description
) on public.association to hoa_app;

-- Which Association an address names. The address is public, so this may look
-- across Associations; it returns only the id, and the caller then scopes to it.
create function public.association_id_for_subdomain(p_subdomain text) returns uuid
  language sql stable
  security definer
  set search_path = ''
as $$
  select id from public.association where subdomain = lower(p_subdomain)
$$;

revoke all on function public.association_id_for_subdomain(text) from public;
grant execute on function public.association_id_for_subdomain(text) to hoa_app;

------------------------------------------------------------------------------
-- Annual budget including reserves, per fiscal year, with history (D-069)
------------------------------------------------------------------------------

create table public.association_budget (
  id uuid primary key default gen_random_uuid(),
  association_id uuid not null references public.association (id),
  fiscal_year smallint not null check (fiscal_year between 1900 and 2999),
  amount_cents bigint not null check (amount_cents >= 0),
  recorded_at timestamptz not null,
  -- Insertion order: breaks ties between figures recorded at the same instant.
  sequence bigint generated always as identity
);

create index association_budget_by_year
  on public.association_budget (association_id, fiscal_year, recorded_at desc, sequence desc);

alter table public.association_budget enable row level security;

create policy association_budget_in_scope on public.association_budget
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

-- Insert-only: a corrected figure is a new row.
grant select, insert on public.association_budget to hoa_app;

------------------------------------------------------------------------------
-- Launching and taking the site offline (D-071, D-147)
------------------------------------------------------------------------------

create type public.site_status_change as enum ('launched', 'taken_offline');

create table public.site_status_event (
  id uuid primary key default gen_random_uuid(),
  association_id uuid not null references public.association (id),
  change public.site_status_change not null,
  occurred_at timestamptz not null,
  authorising_director text not null check (btrim(authorising_director) <> ''),
  -- Why the site was taken offline; only on taken_offline.
  reason text check (btrim(reason) <> ''),
  -- The Previous website recorded at launch: an address, or 'none'.
  previous_website text check (btrim(previous_website) <> ''),
  check ((change = 'taken_offline') = (reason is not null)),
  -- Insertion order: breaks ties between events at the same instant.
  sequence bigint generated always as identity,
  check (change = 'launched' or previous_website is null)
);

create index site_status_event_latest
  on public.site_status_event (association_id, occurred_at desc, sequence desc);

alter table public.site_status_event enable row level security;

create policy site_status_event_in_scope on public.site_status_event
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.site_status_event to hoa_app;

------------------------------------------------------------------------------
-- Audit log (D-122)
------------------------------------------------------------------------------

create table public.audit_log (
  id bigint generated always as identity primary key,
  association_id uuid references public.association (id),
  occurred_at timestamptz not null,
  actor_kind text not null check (actor_kind in ('staff', 'manager')),
  actor_id uuid not null,
  actor_name text not null check (btrim(actor_name) <> ''),
  command text not null check (btrim(command) <> ''),
  detail jsonb not null default '{}'::jsonb
);

create index audit_log_by_association on public.audit_log (association_id, occurred_at, id);

alter table public.audit_log enable row level security;

create policy audit_log_in_scope on public.audit_log
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.audit_log to hoa_app;

-- Not even the table owner may change or remove an entry.
create function public.refuse_audit_log_change() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  raise exception 'The audit log cannot be changed or deleted'
    using errcode = 'insufficient_privilege';
end
$$;

create trigger audit_log_is_append_only
  before update or delete on public.audit_log
  for each row execute function public.refuse_audit_log_change();

create trigger audit_log_cannot_be_truncated
  before truncate on public.audit_log
  for each statement execute function public.refuse_audit_log_change();

------------------------------------------------------------------------------
-- Belt and braces: nothing above granted DELETE or TRUNCATE, and the API
-- roles hold nothing on these tables.
------------------------------------------------------------------------------

revoke delete, truncate on all tables in schema public from hoa_app;
revoke all on all tables in schema public from anon, authenticated, service_role;
revoke all on all sequences in schema public from anon, authenticated, service_role;
