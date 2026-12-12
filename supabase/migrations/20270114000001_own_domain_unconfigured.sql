-- A check that finds a configured own domain broken ends the redirect (D-239).
--
-- * A check that fails on a configured own domain records 'unconfigured'. The
--   subdomain and former subdomains then serve the Public Site and Owner Area
--   again, until a check finds the domain configured and records 'configured'.
-- * A check that changes nothing records no event. Every check is still logged,
--   and the log entry says which event, if any, it recorded.
-- * Nothing checks on a schedule: staff run the check.

------------------------------------------------------------------------------
-- Own domains now
------------------------------------------------------------------------------

-- Each Association's own domain now: the domain of its latest event unless that
-- released it. It is configured when the latest 'configured' or 'unconfigured'
-- event since its connection is 'configured', and has stopped working since
-- unconfigured_at when that event is 'unconfigured'. A view with no grants,
-- read only by the definer functions and the views below.
create or replace view public.own_domain_current as
select
  c.association_id,
  c.domain,
  coalesce(s.change = 'configured', false) as configured,
  c.dns_records,
  c.occurred_at as connected_at,
  case when s.change = 'unconfigured' then s.occurred_at end as unconfigured_at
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
left join lateral (
  select k.change, k.occurred_at
  from public.own_domain_event k
  where k.association_id = c.association_id
    and k.domain = c.domain
    and k.change in ('configured', 'unconfigured')
    and (k.occurred_at, k.sequence) > (c.occurred_at, c.sequence)
  order by k.occurred_at desc, k.sequence desc
  limit 1
) s on true
where l.change <> 'released';

revoke all on public.own_domain_current from public, anon, authenticated, service_role, hoa_app;

------------------------------------------------------------------------------
-- Checking an own domain
------------------------------------------------------------------------------

-- It now returns the event the check recorded, so it is replaced, not altered.
drop function staff_console.record_own_domain_check(uuid, timestamptz, uuid, text, boolean);

-- Records a check of the own domain's DNS with hosting. Found configured when it
-- wasn't, the subdomain redirects to it from then on; found broken when it was
-- configured, the subdomain serves the site again. Either way the check is
-- logged. Returns the event recorded, or null when the check changed nothing.
create function staff_console.record_own_domain_check(
  p_staff_id uuid,
  p_now timestamptz,
  p_association_id uuid,
  p_domain text,
  p_configured boolean
) returns public.own_domain_change
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text := staff_console.acting_staff_name(p_staff_id);
  v_current record;
  v_change public.own_domain_change;
begin
  perform staff_console.refuse_if_left(p_association_id);
  select d.domain, d.configured into v_current from public.own_domain_current d where d.association_id = p_association_id;
  if v_current.domain is distinct from lower(btrim(p_domain)) then
    raise exception '% is not the Association''s own domain', p_domain using errcode = 'check_violation';
  end if;
  if p_configured and not v_current.configured then
    v_change := 'configured';
  elsif not p_configured and v_current.configured then
    v_change := 'unconfigured';
  end if;
  if v_change is not null then
    insert into public.own_domain_event (association_id, domain, change, occurred_at)
    values (p_association_id, v_current.domain, v_change, p_now);
  end if;

  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values (
    p_association_id, p_now, 'staff', p_staff_id, v_staff_name, 'domain.check',
    jsonb_build_object('domain', v_current.domain, 'configured', p_configured, 'change', v_change)
  );
  return v_change;
end
$$;

revoke all on function staff_console.record_own_domain_check(uuid, timestamptz, uuid, text, boolean) from public;
grant execute on function staff_console.record_own_domain_check(uuid, timestamptz, uuid, text, boolean) to hoa_staff;

------------------------------------------------------------------------------
-- The Staff Console's views
------------------------------------------------------------------------------

-- The setup facts gain when the own domain stopped working, if it has.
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
  (select y.association_id from public.demo_archive y where y.replaced_by = a.id) as replaces,
  d.unconfigured_at as own_domain_unconfigured_at
from public.association a
left join public.own_domain_current d on d.association_id = a.id
left join public.association_departure l on l.association_id = a.id
left join public.demo_archive x on x.association_id = a.id;
