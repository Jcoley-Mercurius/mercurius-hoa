-- Demo resets (D-122, D-150, D-157).
--
-- * A reset seeds a fresh demo Association from Heron Reach on a temporary
--   subdomain. Then one transaction archives the old demo and moves to the fresh
--   one its subdomain, its former subdomains, its own domain and every Manager
--   who can sign in. Nothing is deleted (D-122).
-- * An archived demo is read-only like an Association that has left (D-073). It
--   serves nothing at any address, and no real Manager holds a role on it, so
--   only the Staff Console lists it.
-- * A seed that never finished, because it failed or another reset of the same
--   demo finished first, is archived too, replacing nothing.
-- * Mercurius Staff reset through a staff_console function; a Manager of the
--   demo through one the app role may run. Each writes the reset's audit entry on
--   both Associations in the same transaction: Mercurius activity for staff, the
--   Manager's own action otherwise (D-114).

------------------------------------------------------------------------------
-- Archived demos
------------------------------------------------------------------------------

create table public.demo_archive (
  association_id uuid primary key references public.association (id),
  archived_at timestamptz not null,
  -- The fresh demo that replaced it; null for a reset's seed that never finished.
  replaced_by uuid unique references public.association (id)
    check (replaced_by <> association_id),
  -- The subdomain it had until then. It now serves the fresh demo, or nothing.
  subdomain text not null,
  -- Who reset it, or started the seed that never finished.
  actor_kind text not null check (actor_kind in ('staff', 'manager')),
  actor_id uuid not null,
  actor_name text not null check (btrim(actor_name) <> '')
);

create index demo_archive_by_archived_at on public.demo_archive (archived_at desc);

alter table public.demo_archive enable row level security;

create policy demo_archive_in_scope on public.demo_archive
  for select to hoa_app
  using (association_id = public.current_association_id());

-- Written only by the functions below.
grant select on public.demo_archive to hoa_app;

-- An archived demo's records are read-only, as a departed Association's are.
-- The restrictive policies of 20261230000000 already call this on every table.
create or replace function public.association_read_only(p_association_id uuid) returns boolean
  language sql stable
  security definer
  set search_path = ''
as $$
  select exists (select 1 from public.association_departure d where d.association_id = p_association_id)
    or exists (select 1 from public.demo_archive x where x.association_id = p_association_id)
$$;

------------------------------------------------------------------------------
-- Managers moved by a reset
------------------------------------------------------------------------------

-- A role a reset granted carries no invitation: it names the role it replaced
-- on the archived demo, which the same reset removed.
alter table public.manager_role
  add column moved_from uuid unique references public.manager_role (id);

------------------------------------------------------------------------------
-- The reset
------------------------------------------------------------------------------

-- The address an archived demo is given: its subdomain must be something, and
-- this one no Association would choose. The router serves nothing for it.
create function public.archived_subdomain(p_association_id uuid) returns text
  language sql immutable
  set search_path = ''
as $$
  select 'archived-' || replace(p_association_id::text, '-', '')
$$;

revoke all on function public.archived_subdomain(uuid) from public;

-- Archives p_old and moves its address and real Managers to p_new, a freshly
-- seeded demo that no real Manager holds yet. Granted to nobody: the two
-- functions after it check who is acting and call it.
create function public.complete_demo_reset(
  p_now timestamptz,
  p_old uuid,
  p_new uuid,
  p_actor_kind text,
  p_actor_id uuid,
  p_actor_name text
) returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_old public.association;
  v_new public.association;
  v_domain record;
  v_role record;
  v_managers jsonb := '[]'::jsonb;
begin
  -- Addresses are given out one at a time (20261230000000), and two resets of
  -- one demo can't both finish.
  perform pg_advisory_xact_lock(hashtext('mercurius-hoa addresses'));

  select * into v_old from public.association where id = p_old for update;
  if not found then
    raise exception 'There is no such Association' using errcode = 'no_data_found';
  end if;
  if not v_old.demo then
    raise exception 'Only a demo Association can be reset' using errcode = 'check_violation';
  end if;
  if public.association_read_only(p_old) then
    raise exception 'The demo has already been reset, or its records are read-only' using errcode = 'check_violation';
  end if;

  select * into v_new from public.association where id = p_new for update;
  if not found or p_new = p_old then
    raise exception 'There is no fresh demo to reset to' using errcode = 'no_data_found';
  end if;
  if not v_new.demo or public.association_read_only(p_new) then
    raise exception 'The fresh copy must be a demo that is not archived' using errcode = 'check_violation';
  end if;
  if exists (
    select 1 from public.current_manager_role r
    join people."user" u on u.id = r.person_id
    where r.association_id = p_new and not u.sign_in_disabled
  ) or exists (select 1 from public.manager_invitation i where i.association_id = p_new) then
    raise exception 'The fresh copy already has Managers of its own' using errcode = 'check_violation';
  end if;

  -- The old demo is archived and gives up its address.
  insert into public.demo_archive (association_id, archived_at, replaced_by, subdomain, actor_kind, actor_id, actor_name)
  values (p_old, p_now, p_new, v_old.subdomain, p_actor_kind, p_actor_id, p_actor_name);
  update public.association set subdomain = public.archived_subdomain(p_old) where id = p_old;
  -- The fresh demo's temporary subdomain was never anyone's address, so it is not kept.
  update public.association set subdomain = v_old.subdomain where id = p_new;
  -- Earlier subdomains keep redirecting to the demo at its address (D-065).
  update public.former_subdomain set association_id = p_new where association_id = p_old;

  -- So does its own domain, if it has one: hosting serves it for the app, not
  -- for one Association, so only the records move.
  select d.domain, d.configured, d.dns_records into v_domain
  from public.own_domain_current d where d.association_id = p_old;
  if v_domain.domain is not null then
    insert into public.own_domain_event (association_id, domain, change, occurred_at)
    values (p_old, v_domain.domain, 'released', p_now);
    insert into public.own_domain_event (association_id, domain, change, occurred_at, dns_records)
    values (p_new, v_domain.domain, 'connected', p_now, v_domain.dns_records);
    if v_domain.configured then
      insert into public.own_domain_event (association_id, domain, change, occurred_at)
      values (p_new, v_domain.domain, 'configured', p_now);
    end if;
  end if;

  -- Every Manager who can sign in moves to the fresh demo (D-150). The fictional
  -- Manager stays: the seed made the fresh demo its own.
  for v_role in
    select r.id, r.person_id, u.name
    from public.current_manager_role r
    join people."user" u on u.id = r.person_id
    where r.association_id = p_old and not u.sign_in_disabled
    order by r.granted_at, r.id
  loop
    insert into public.manager_removal (manager_role_id, association_id, removed_at, reason)
    values (v_role.id, p_old, p_now, 'The demo was reset: they manage the fresh demo instead.');
    insert into public.manager_role (association_id, person_id, granted_at, moved_from)
    values (p_new, v_role.person_id, p_now, v_role.id);
    v_managers := v_managers || jsonb_build_object('personId', v_role.person_id, 'name', v_role.name);
  end loop;

  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values
    (p_old, p_now, p_actor_kind, p_actor_id, p_actor_name, 'association.reset_demo',
      jsonb_build_object('replacedBy', p_new, 'subdomain', v_old.subdomain, 'managers', v_managers,
        'ownDomain', v_domain.domain)),
    (p_new, p_now, p_actor_kind, p_actor_id, p_actor_name, 'association.reset_demo',
      jsonb_build_object('replaces', p_old, 'subdomain', v_old.subdomain, 'managers', v_managers,
        'ownDomain', v_domain.domain));
end
$$;

revoke all on function public.complete_demo_reset(timestamptz, uuid, uuid, text, uuid, text) from public;

-- A Manager resets the demo they are working in: the app's current Association.
-- They must hold a role on it and be able to sign in.
create function public.reset_demo(p_person_id uuid, p_now timestamptz, p_new uuid) returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_old uuid := public.current_association_id();
  v_name text;
begin
  select u.name into v_name
  from public.current_manager_role r
  join people."user" u on u.id = r.person_id
  where r.association_id = v_old and r.person_id = p_person_id and not u.sign_in_disabled;
  if v_name is null then
    raise exception 'Only a Manager of the demo may reset it' using errcode = 'insufficient_privilege';
  end if;
  perform public.complete_demo_reset(p_now, v_old, p_new, 'manager', p_person_id, v_name);
end
$$;

revoke all on function public.reset_demo(uuid, timestamptz, uuid) from public;
grant execute on function public.reset_demo(uuid, timestamptz, uuid) to hoa_app;

-- Mercurius Staff reset a demo from the Staff Console (D-157): Mercurius activity.
create function staff_console.reset_demo(p_staff_id uuid, p_now timestamptz, p_old uuid, p_new uuid) returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text := staff_console.acting_staff_name(p_staff_id);
begin
  perform public.complete_demo_reset(p_now, p_old, p_new, 'staff', p_staff_id, v_staff_name);
end
$$;

revoke all on function staff_console.reset_demo(uuid, timestamptz, uuid, uuid) from public;
grant execute on function staff_console.reset_demo(uuid, timestamptz, uuid, uuid) to hoa_staff;

-- Archives a seed that never finished: one that failed partway, or lost to
-- another reset of the same demo. Only a demo nobody real manages or has been
-- invited to manage can be archived this way. Its subdomain is given up.
create function public.archive_unfinished_demo(
  p_now timestamptz,
  p_association_id uuid,
  p_actor_kind text,
  p_actor_id uuid,
  p_actor_name text
) returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_association public.association;
begin
  perform pg_advisory_xact_lock(hashtext('mercurius-hoa addresses'));
  select * into v_association from public.association where id = p_association_id for update;
  if not found then
    raise exception 'There is no such Association' using errcode = 'no_data_found';
  end if;
  if not v_association.demo or public.association_read_only(p_association_id) then
    raise exception 'Only a demo that is not archived can be archived' using errcode = 'check_violation';
  end if;
  if exists (
    select 1 from public.current_manager_role r
    join people."user" u on u.id = r.person_id
    where r.association_id = p_association_id and not u.sign_in_disabled
  ) or exists (select 1 from public.manager_invitation i where i.association_id = p_association_id) then
    raise exception 'A demo with real Managers is reset, not archived' using errcode = 'check_violation';
  end if;

  insert into public.demo_archive (association_id, archived_at, replaced_by, subdomain, actor_kind, actor_id, actor_name)
  values (p_association_id, p_now, null, v_association.subdomain, p_actor_kind, p_actor_id, p_actor_name);
  update public.association set subdomain = public.archived_subdomain(p_association_id) where id = p_association_id;

  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values (p_association_id, p_now, p_actor_kind, p_actor_id, p_actor_name, 'association.archive_unfinished_demo',
    jsonb_build_object('subdomain', v_association.subdomain));
end
$$;

revoke all on function public.archive_unfinished_demo(timestamptz, uuid, text, uuid, text) from public;
grant execute on function public.archive_unfinished_demo(timestamptz, uuid, text, uuid, text) to hoa_app;

------------------------------------------------------------------------------
-- The Staff Console's views
------------------------------------------------------------------------------

-- The setup facts gain whether a demo is archived, and what replaced it.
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
  l.written_instruction as left_written_instruction,
  a.firm_name,
  a.firm_phone,
  x.archived_at,
  x.subdomain as archived_from_subdomain,
  x.replaced_by,
  x.actor_kind as archived_by_kind,
  x.actor_name as archived_by_name,
  (select y.association_id from public.demo_archive y where y.replaced_by = a.id) as replaces
from public.association a
left join public.own_domain_current d on d.association_id = a.id
left join public.association_departure l on l.association_id = a.id
left join public.demo_archive x on x.association_id = a.id;

------------------------------------------------------------------------------
-- Belt and braces, as before.
------------------------------------------------------------------------------

revoke all on public.demo_archive from hoa_staff, hoa_staff_auth, anon, authenticated, service_role;
revoke delete, truncate on all tables in schema public from hoa_app;
