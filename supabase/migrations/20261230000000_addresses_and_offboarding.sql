-- Subdomains, own domains and offboarding (D-065, D-071, D-073, D-119, D-121).
--
-- * An Association's subdomain may be changed by Mercurius Staff. Each one it
--   gives up is kept as a former subdomain, which redirects to its current
--   address and is never given to another Association.
-- * Mercurius Staff connect an Association's own domain. It serves the site at
--   once; the subdomain redirects to it only once hosting reports it configured.
--   Connecting, the check that finds it configured, and releasing are events,
--   never changed.
-- * When an Association leaves, Mercurius Staff record its departure on a
--   director's written instruction: the site goes offline, its own domain is
--   released and its data becomes read-only. Row-level security refuses every
--   write the app role would make to its records; the audit log and e-mail
--   delivery records stay writable, so a logged read or a retry is still kept.
-- * Each change is a staff_console function that writes its Mercurius activity
--   entry in the same transaction (D-114, D-121).

------------------------------------------------------------------------------
-- Former subdomains (D-065)
------------------------------------------------------------------------------

create table public.former_subdomain (
  subdomain text primary key
    check (subdomain ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'),
  association_id uuid not null references public.association (id),
  retired_at timestamptz not null
);

create index former_subdomain_by_association on public.former_subdomain (association_id);

alter table public.former_subdomain enable row level security;

-- Written only by the Staff Console's functions; the app role reads none of it.

------------------------------------------------------------------------------
-- Own domains (D-065, D-119)
------------------------------------------------------------------------------

create type public.own_domain_change as enum ('connected', 'configured', 'released');

create table public.own_domain_event (
  id uuid primary key default gen_random_uuid(),
  association_id uuid not null references public.association (id),
  -- A lower-case host name of at least two labels, such as heronreach.org.
  domain text not null
    check (domain ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$'
      and length(domain) <= 253),
  change public.own_domain_change not null,
  occurred_at timestamptz not null,
  -- The DNS records hosting asked for, kept when the domain is connected.
  dns_records jsonb check ((change = 'connected') = (dns_records is not null)),
  -- Insertion order: breaks ties between events at the same instant.
  sequence bigint generated always as identity
);

create index own_domain_event_latest
  on public.own_domain_event (association_id, occurred_at desc, sequence desc);
create index own_domain_event_by_domain on public.own_domain_event (domain);

alter table public.own_domain_event enable row level security;

-- Each Association's own domain now: the domain of its latest event unless that
-- released it, configured once a 'configured' event follows its connection. A
-- view with no grants, read only by the definer functions and the views below.
create view public.own_domain_current as
select
  c.association_id,
  c.domain,
  exists (
    select 1 from public.own_domain_event k
    where k.association_id = c.association_id
      and k.domain = c.domain
      and k.change = 'configured'
      and (k.occurred_at, k.sequence) > (c.occurred_at, c.sequence)
  ) as configured,
  c.dns_records,
  c.occurred_at as connected_at
from (
  select distinct on (e.association_id) e.association_id, e.domain, e.dns_records, e.occurred_at, e.sequence
  from public.own_domain_event e
  where e.change = 'connected'
  order by e.association_id, e.occurred_at desc, e.sequence desc
) c
join (
  select distinct on (e.association_id) e.association_id, e.domain, e.change
  from public.own_domain_event e
  order by e.association_id, e.occurred_at desc, e.sequence desc
) l on l.association_id = c.association_id and l.domain = c.domain
where l.change <> 'released';

revoke all on public.own_domain_current from public, anon, authenticated, service_role, hoa_app;

------------------------------------------------------------------------------
-- Leaving Mercurius HOA (D-071, D-073)
------------------------------------------------------------------------------

create table public.association_departure (
  association_id uuid primary key references public.association (id),
  left_at timestamptz not null,
  -- The director whose written instruction it was, and how it was given.
  authorising_director text not null check (btrim(authorising_director) <> ''),
  written_instruction text not null check (btrim(written_instruction) <> ''),
  recorded_by_staff_id uuid not null
);

alter table public.association_departure enable row level security;

create policy association_departure_in_scope on public.association_departure
  for select to hoa_app
  using (association_id = public.current_association_id());

-- The Workspace reads it to say the records are read-only.
grant select on public.association_departure to hoa_app;

-- Whether an Association's records are read-only: it has left. A demo archived
-- by a reset (D-157) will join this when that ticket lands.
create function public.association_read_only(p_association_id uuid) returns boolean
  language sql stable
  security definer
  set search_path = ''
as $$
  select exists (select 1 from public.association_departure d where d.association_id = p_association_id)
$$;

revoke all on function public.association_read_only(uuid) from public;
grant execute on function public.association_read_only(uuid) to hoa_app;

-- Every table the app role writes an Association's records to refuses the write
-- once the Association is read-only. Restrictive policies are ANDed with the
-- in-scope ones, so nothing else changes. The audit log and e-mail delivery
-- records are left out: a logged export, or the hand-over of an e-mail recorded
-- before the departure, is not a change to the records.
do $$
declare
  v_table record;
  v_key text;
begin
  for v_table in
    select c.relname as name
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind = 'r'
      and c.relname not in ('audit_log', 'email_delivery')
      and (
        c.relname = 'association'
        or exists (
          select 1 from pg_attribute a
          where a.attrelid = c.oid and a.attname = 'association_id' and not a.attisdropped
        )
      )
  loop
    v_key := case when v_table.name = 'association' then 'id' else 'association_id' end;
    execute format(
      'create policy %I on public.%I as restrictive for insert to hoa_app with check (not public.association_read_only(%I))',
      v_table.name || '_not_read_only_insert', v_table.name, v_key
    );
    execute format(
      'create policy %I on public.%I as restrictive for update to hoa_app using (not public.association_read_only(%I)) with check (not public.association_read_only(%I))',
      v_table.name || '_not_read_only_update', v_table.name, v_key, v_key
    );
  end loop;
end
$$;

------------------------------------------------------------------------------
-- Which Association an address names (D-065, D-119)
------------------------------------------------------------------------------

-- What the address router needs to know about a host: the Association it names,
-- how (its current subdomain, a former one, or its own domain), its current
-- subdomain, its own domain and whether that is configured, and whether it has
-- left. The address is public, so this may look across Associations.
create function public.site_address(p_subdomain text, p_domain text)
  returns table (
    association_id uuid,
    matched text,
    subdomain text,
    own_domain text,
    own_domain_configured boolean,
    read_only boolean
  )
  language sql stable
  security definer
  set search_path = ''
as $$
  with found as (
    select a.id, 'subdomain'::text as matched
    from public.association a
    where p_subdomain is not null and a.subdomain = lower(p_subdomain)
    union all
    select f.association_id, 'former_subdomain'
    from public.former_subdomain f
    where p_subdomain is not null
      and f.subdomain = lower(p_subdomain)
      and not exists (select 1 from public.association a where a.subdomain = f.subdomain)
    union all
    select d.association_id, 'own_domain'
    from public.own_domain_current d
    where p_domain is not null and d.domain = lower(p_domain)
  )
  select
    a.id,
    found.matched,
    a.subdomain,
    d.domain,
    coalesce(d.configured, false),
    public.association_read_only(a.id)
  from found
  join public.association a on a.id = found.id
  left join public.own_domain_current d on d.association_id = a.id
  limit 1
$$;

revoke all on function public.site_address(text, text) from public;
grant execute on function public.site_address(text, text) to hoa_app;

-- Whether a subdomain is anyone's, current or former, so no Association takes it.
create function public.subdomain_in_use(p_subdomain text) returns boolean
  language sql stable
  security definer
  set search_path = ''
as $$
  select exists (select 1 from public.association a where a.subdomain = lower(p_subdomain))
    or exists (select 1 from public.former_subdomain f where f.subdomain = lower(p_subdomain))
$$;

revoke all on function public.subdomain_in_use(text) from public;
grant execute on function public.subdomain_in_use(text) to hoa_app;

------------------------------------------------------------------------------
-- The Staff Console's views
------------------------------------------------------------------------------

-- The setup facts gain the address's own domain and whether the Association has left.
create or replace view staff_console.association_setup as
select
  a.id,
  a.created_at,
  a.legal_name,
  a.display_name,
  a.county,
  a.subdomain,
  a.demo,
  case (
    select e.change
    from public.site_status_event e
    where e.association_id = a.id
    order by e.occurred_at desc, e.sequence desc
    limit 1
  )
    when 'launched' then 'live'
    when 'taken_offline' then 'offline'
    else 'not_launched'
  end as site_status,
  d.domain as own_domain,
  d.configured as own_domain_configured,
  d.dns_records as own_domain_dns_records,
  d.connected_at as own_domain_connected_at,
  l.left_at,
  l.authorising_director as left_authorising_director,
  l.written_instruction as left_written_instruction
from public.association a
left join public.own_domain_current d on d.association_id = a.id
left join public.association_departure l on l.association_id = a.id;

-- An Association's former subdomains, which redirect to its current address.
create view staff_console.former_subdomain as
select f.subdomain, f.association_id, f.retired_at
from public.former_subdomain f;

grant select on staff_console.former_subdomain to hoa_staff;

------------------------------------------------------------------------------
-- The Staff Console's functions
------------------------------------------------------------------------------

-- Refuses a change to an Association that has left: its records are read-only.
create function staff_console.refuse_if_left(p_association_id uuid) returns void
  language plpgsql stable
  security definer
  set search_path = ''
as $$
begin
  if not exists (select 1 from public.association a where a.id = p_association_id) then
    raise exception 'There is no such Association' using errcode = 'no_data_found';
  end if;
  if public.association_read_only(p_association_id) then
    raise exception 'The Association has left Mercurius HOA, so its records are read-only'
      using errcode = 'check_violation';
  end if;
end
$$;

revoke all on function staff_console.refuse_if_left(uuid) from public;

-- Subdomains and domains are given out one at a time, so two staff members can't
-- both take the same one.
create function staff_console.lock_addresses() returns void
  language sql
  security definer
  set search_path = ''
as $$
  select pg_advisory_xact_lock(hashtext('mercurius-hoa addresses'))
$$;

revoke all on function staff_console.lock_addresses() from public;

-- Creating an Association refuses a former subdomain too.
create or replace function staff_console.create_association(
  p_staff_id uuid,
  p_now timestamptz,
  p_association_id uuid,
  p_legal_name text,
  p_county text,
  p_time_zone text,
  p_subdomain text,
  p_demo boolean
) returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text := staff_console.acting_staff_name(p_staff_id);
begin
  perform staff_console.lock_addresses();
  if public.subdomain_in_use(p_subdomain) then
    raise exception 'The subdomain "%" is already in use', p_subdomain using errcode = 'unique_violation';
  end if;

  insert into public.association (id, created_at, legal_name, county, time_zone, subdomain, demo)
  values (p_association_id, p_now, btrim(p_legal_name), p_county, p_time_zone, p_subdomain, p_demo);

  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values (
    p_association_id, p_now, 'staff', p_staff_id, v_staff_name, 'association.create',
    jsonb_build_object(
      'legalName', btrim(p_legal_name), 'county', p_county, 'timeZone', p_time_zone,
      'subdomain', p_subdomain, 'demo', p_demo
    )
  );
end
$$;

-- Inviting a Manager is refused once the Association has left.
create or replace function staff_console.invite_manager(
  p_staff_id uuid,
  p_now timestamptz,
  p_association_id uuid,
  p_email text,
  p_token_hash text,
  p_expires_at timestamptz,
  p_subject text,
  p_body text,
  p_withheld boolean
) returns table (invitation_id uuid, message_id uuid)
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text := staff_console.acting_staff_name(p_staff_id);
  v_email text := lower(btrim(p_email));
  v_invitation_id uuid;
  v_message_id uuid;
begin
  perform staff_console.refuse_if_left(p_association_id);
  if exists (
    select 1 from public.manager_role r join people."user" u on u.id = r.person_id
    where r.association_id = p_association_id and u.email = v_email
  ) then
    raise exception '% is already a Manager of this Association', v_email using errcode = 'unique_violation';
  end if;
  if exists (select 1 from people."user" u where u.email = v_email and u.sign_in_disabled) then
    raise exception '% belongs to a fictional demo person', v_email using errcode = 'check_violation';
  end if;

  insert into public.manager_invitation (association_id, email, token_hash, invited_at, expires_at)
  values (p_association_id, v_email, p_token_hash, p_now, p_expires_at)
  returning id into v_invitation_id;

  insert into public.email_message (association_id, created_at, kind, recipients, subject, body, withheld)
  values (
    p_association_id, p_now, 'manager_invitation', array[v_email], p_subject, p_body,
    case when p_withheld then 'demonstration' end
  )
  returning id into v_message_id;

  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values (
    p_association_id, p_now, 'staff', p_staff_id, v_staff_name, 'manager.invite',
    jsonb_build_object(
      'email', v_email, 'invitationId', v_invitation_id,
      'expiresAt', staff_console.iso_instant(p_expires_at)
    )
  );

  return query select v_invitation_id, case when p_withheld then null else v_message_id end;
end
$$;

-- Changes an Association's subdomain (D-065). The old one is kept as a former
-- subdomain, which redirects; a subdomain anyone else holds or held is refused.
-- Changing back to one of the Association's own former subdomains is allowed.
create function staff_console.change_subdomain(
  p_staff_id uuid,
  p_now timestamptz,
  p_association_id uuid,
  p_subdomain text
) returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text := staff_console.acting_staff_name(p_staff_id);
  v_new text := lower(btrim(p_subdomain));
  v_old text;
begin
  perform staff_console.refuse_if_left(p_association_id);
  perform staff_console.lock_addresses();
  select a.subdomain into v_old from public.association a where a.id = p_association_id for update;
  if v_old = v_new then
    raise exception 'The subdomain is already "%"', v_new using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.association a where a.subdomain = v_new)
    or exists (
      select 1 from public.former_subdomain f where f.subdomain = v_new and f.association_id <> p_association_id
    )
  then
    raise exception 'The subdomain "%" is already in use', v_new using errcode = 'unique_violation';
  end if;

  insert into public.former_subdomain (subdomain, association_id, retired_at)
  values (v_old, p_association_id, p_now)
  on conflict (subdomain) do nothing;
  update public.association set subdomain = v_new where id = p_association_id;

  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values (
    p_association_id, p_now, 'staff', p_staff_id, v_staff_name, 'association.change_subdomain',
    jsonb_build_object('from', v_old, 'to', v_new)
  );
end
$$;

-- Records an own domain connected on hosting, with the DNS records hosting asked
-- for (D-065, D-119). An Association has one own domain at a time, and a domain
-- belongs to one Association at a time. If hosting already finds it configured,
-- that is recorded too.
create function staff_console.connect_own_domain(
  p_staff_id uuid,
  p_now timestamptz,
  p_association_id uuid,
  p_domain text,
  p_dns_records jsonb,
  p_configured boolean
) returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text := staff_console.acting_staff_name(p_staff_id);
  v_domain text := lower(btrim(p_domain));
  v_current text;
begin
  perform staff_console.refuse_if_left(p_association_id);
  perform staff_console.lock_addresses();
  select d.domain into v_current from public.own_domain_current d where d.association_id = p_association_id;
  if v_current is not null then
    raise exception 'The Association already has its own domain, %', v_current using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.own_domain_current d where d.domain = v_domain) then
    raise exception '% is another Association''s own domain', v_domain using errcode = 'unique_violation';
  end if;

  insert into public.own_domain_event (association_id, domain, change, occurred_at, dns_records)
  values (p_association_id, v_domain, 'connected', p_now, p_dns_records);
  if p_configured then
    insert into public.own_domain_event (association_id, domain, change, occurred_at)
    values (p_association_id, v_domain, 'configured', p_now);
  end if;

  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values (
    p_association_id, p_now, 'staff', p_staff_id, v_staff_name, 'domain.connect',
    jsonb_build_object('domain', v_domain, 'configured', p_configured, 'dnsRecords', p_dns_records)
  );
end
$$;

-- Records a check of the own domain's DNS with hosting. Found configured, the
-- subdomain redirects to it from then on; either way the check is logged.
create function staff_console.record_own_domain_check(
  p_staff_id uuid,
  p_now timestamptz,
  p_association_id uuid,
  p_domain text,
  p_configured boolean
) returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text := staff_console.acting_staff_name(p_staff_id);
  v_current record;
begin
  perform staff_console.refuse_if_left(p_association_id);
  select d.domain, d.configured into v_current from public.own_domain_current d where d.association_id = p_association_id;
  if v_current.domain is distinct from lower(btrim(p_domain)) then
    raise exception '% is not the Association''s own domain', p_domain using errcode = 'check_violation';
  end if;
  if p_configured and not v_current.configured then
    insert into public.own_domain_event (association_id, domain, change, occurred_at)
    values (p_association_id, v_current.domain, 'configured', p_now);
  end if;

  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values (
    p_association_id, p_now, 'staff', p_staff_id, v_staff_name, 'domain.check',
    jsonb_build_object('domain', v_current.domain, 'configured', p_configured)
  );
end
$$;

-- Records an own domain released from hosting: it serves nothing from then on,
-- and the subdomain serves the site again.
create function staff_console.release_own_domain(
  p_staff_id uuid,
  p_now timestamptz,
  p_association_id uuid,
  p_domain text
) returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text := staff_console.acting_staff_name(p_staff_id);
  v_current text;
begin
  perform staff_console.refuse_if_left(p_association_id);
  select d.domain into v_current from public.own_domain_current d where d.association_id = p_association_id;
  if v_current is distinct from lower(btrim(p_domain)) then
    raise exception '% is not the Association''s own domain', p_domain using errcode = 'check_violation';
  end if;

  insert into public.own_domain_event (association_id, domain, change, occurred_at)
  values (p_association_id, v_current, 'released', p_now);

  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values (
    p_association_id, p_now, 'staff', p_staff_id, v_staff_name, 'domain.release',
    jsonb_build_object('domain', v_current)
  );
end
$$;

-- Records that an Association has left Mercurius HOA, on a director's written
-- instruction (D-071, D-073): its site goes offline, its own domain is released
-- and its records become read-only. Nothing is deleted. It can't be undone in
-- the first release.
create function staff_console.record_departure(
  p_staff_id uuid,
  p_now timestamptz,
  p_association_id uuid,
  p_authorising_director text,
  p_written_instruction text
) returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text := staff_console.acting_staff_name(p_staff_id);
  v_director text := btrim(p_authorising_director);
  v_instruction text := btrim(p_written_instruction);
  v_status public.site_status_change;
  v_domain text;
begin
  perform staff_console.refuse_if_left(p_association_id);
  perform staff_console.lock_addresses();

  select e.change into v_status
  from public.site_status_event e
  where e.association_id = p_association_id
  order by e.occurred_at desc, e.sequence desc
  limit 1;
  if v_status = 'launched' then
    insert into public.site_status_event (association_id, change, occurred_at, authorising_director, reason)
    values (p_association_id, 'taken_offline', p_now, v_director, 'The Association left Mercurius HOA.');
  end if;

  select d.domain into v_domain from public.own_domain_current d where d.association_id = p_association_id;
  if v_domain is not null then
    insert into public.own_domain_event (association_id, domain, change, occurred_at)
    values (p_association_id, v_domain, 'released', p_now);
  end if;

  insert into public.association_departure (
    association_id, left_at, authorising_director, written_instruction, recorded_by_staff_id
  )
  values (p_association_id, p_now, v_director, v_instruction, p_staff_id);

  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values (
    p_association_id, p_now, 'staff', p_staff_id, v_staff_name, 'association.leave',
    jsonb_build_object(
      'authorisingDirector', v_director,
      'writtenInstruction', v_instruction,
      'tookSiteOffline', v_status is not distinct from 'launched'::public.site_status_change,
      'releasedDomain', v_domain
    )
  );
end
$$;

revoke all on function staff_console.change_subdomain(uuid, timestamptz, uuid, text) from public;
revoke all on function staff_console.connect_own_domain(uuid, timestamptz, uuid, text, jsonb, boolean) from public;
revoke all on function staff_console.record_own_domain_check(uuid, timestamptz, uuid, text, boolean) from public;
revoke all on function staff_console.release_own_domain(uuid, timestamptz, uuid, text) from public;
revoke all on function staff_console.record_departure(uuid, timestamptz, uuid, text, text) from public;

grant execute on function staff_console.change_subdomain(uuid, timestamptz, uuid, text) to hoa_staff;
grant execute on function staff_console.connect_own_domain(uuid, timestamptz, uuid, text, jsonb, boolean) to hoa_staff;
grant execute on function staff_console.record_own_domain_check(uuid, timestamptz, uuid, text, boolean) to hoa_staff;
grant execute on function staff_console.release_own_domain(uuid, timestamptz, uuid, text) to hoa_staff;
grant execute on function staff_console.record_departure(uuid, timestamptz, uuid, text, text) to hoa_staff;

------------------------------------------------------------------------------
-- Belt and braces, as before: the Staff Console role holds nothing on any
-- table, and the app role can delete nothing.
------------------------------------------------------------------------------

revoke all on public.former_subdomain, public.own_domain_event, public.association_departure
  from hoa_staff, hoa_staff_auth, anon, authenticated, service_role;
revoke delete, truncate on all tables in schema public from hoa_app;