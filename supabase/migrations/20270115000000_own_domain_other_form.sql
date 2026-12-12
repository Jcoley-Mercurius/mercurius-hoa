-- An own domain's other form (D-240).
--
-- * Connecting a bare domain also adds its www. form to hosting, and connecting
--   a www. name adds its bare domain, as a permanent redirect to the name staff
--   typed. Hosting decides which names are bare; the app records the result.
-- * The other form is recorded with the own domain's connection: its DNS
--   records when hosting added it, or why it wasn't added. Configured still
--   means the name staff typed only.
-- * A name is one Association's at a time, as its own domain or as the other
--   form hosting added for it. The other form is released with the own domain,
--   on leaving too, and a demo reset moves it with the own domain.

------------------------------------------------------------------------------
-- The other form, recorded with the connection
------------------------------------------------------------------------------

alter table public.own_domain_event
  -- The www. or bare form of the domain, on a connection whose domain has one.
  add column other_form text
    check (other_form ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$'
      and length(other_form) <= 253),
  -- The DNS records hosting asked for when it added the other form.
  add column other_form_dns_records jsonb,
  -- Why the other form wasn't added: hosting refused it, or it is another
  -- Association's.
  add column other_form_refusal text check (btrim(other_form_refusal) <> ''),
  add constraint own_domain_event_other_form_on_connection
    check (change = 'connected' or other_form is null),
  add constraint own_domain_event_other_form_added_or_refused
    check (
      case
        when other_form is null then other_form_dns_records is null and other_form_refusal is null
        else (other_form_dns_records is null) <> (other_form_refusal is null)
      end
    );

create index own_domain_event_by_other_form on public.own_domain_event (other_form) where other_form is not null;

------------------------------------------------------------------------------
-- Own domains now
------------------------------------------------------------------------------

-- As before, with the connection's other form after the existing columns.
create or replace view public.own_domain_current as
select
  c.association_id,
  c.domain,
  coalesce(s.change = 'configured', false) as configured,
  c.dns_records,
  c.occurred_at as connected_at,
  case when s.change = 'unconfigured' then s.occurred_at end as unconfigured_at,
  c.other_form,
  c.other_form_dns_records,
  c.other_form_refusal
from (
  select distinct on (e.association_id)
    e.association_id, e.domain, e.dns_records, e.occurred_at, e.sequence,
    e.other_form, e.other_form_dns_records, e.other_form_refusal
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

-- The Association a name belongs to: as its own domain, or as the other form
-- hosting added for it. Null when it is nobody's.
create function public.own_domain_holder(p_domain text) returns uuid
  language sql stable
  security definer
  set search_path = ''
as $$
  select d.association_id
  from public.own_domain_current d
  where d.domain = lower(btrim(p_domain))
    or (d.other_form = lower(btrim(p_domain)) and d.other_form_refusal is null)
  limit 1
$$;

revoke all on function public.own_domain_holder(text) from public;

------------------------------------------------------------------------------
-- Connecting an own domain
------------------------------------------------------------------------------

-- It gains the other form, so it is replaced, not altered. The new arguments
-- default to none, as for a domain that has no other form.
drop function staff_console.connect_own_domain(uuid, timestamptz, uuid, text, jsonb, boolean);

-- Records an own domain connected on hosting, with the DNS records hosting asked
-- for (D-065, D-119), and its other form: added, with its own records, or
-- refused, with the reason (D-240). An Association has one own domain at a
-- time, and a name belongs to one Association at a time. If hosting already
-- finds the domain configured, that is recorded too.
create function staff_console.connect_own_domain(
  p_staff_id uuid,
  p_now timestamptz,
  p_association_id uuid,
  p_domain text,
  p_dns_records jsonb,
  p_configured boolean,
  p_other_form text default null,
  p_other_form_dns_records jsonb default null,
  p_other_form_refusal text default null
) returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text := staff_console.acting_staff_name(p_staff_id);
  v_domain text := lower(btrim(p_domain));
  v_other text := lower(btrim(p_other_form));
  v_refusal text := nullif(btrim(p_other_form_refusal), '');
  v_current text;
begin
  perform staff_console.refuse_if_left(p_association_id);
  perform staff_console.lock_addresses();
  select d.domain into v_current from public.own_domain_current d where d.association_id = p_association_id;
  if v_current is not null then
    raise exception 'The Association already has its own domain, %', v_current using errcode = 'check_violation';
  end if;
  if public.own_domain_holder(v_domain) is not null then
    raise exception '% is another Association''s own domain or its other form', v_domain
      using errcode = 'unique_violation';
  end if;
  if v_other is not null and v_refusal is null and public.own_domain_holder(v_other) is not null then
    raise exception '% is another Association''s own domain or its other form', v_other
      using errcode = 'unique_violation';
  end if;

  insert into public.own_domain_event (
    association_id, domain, change, occurred_at, dns_records, other_form, other_form_dns_records, other_form_refusal
  )
  values (
    p_association_id, v_domain, 'connected', p_now, p_dns_records, v_other,
    case when v_refusal is null then p_other_form_dns_records end, v_refusal
  );
  if p_configured then
    insert into public.own_domain_event (association_id, domain, change, occurred_at)
    values (p_association_id, v_domain, 'configured', p_now);
  end if;

  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values (
    p_association_id, p_now, 'staff', p_staff_id, v_staff_name, 'domain.connect',
    jsonb_build_object('domain', v_domain, 'configured', p_configured, 'dnsRecords', p_dns_records)
      || case when v_other is null then '{}'::jsonb else jsonb_build_object(
        'otherForm', v_other,
        'otherFormDnsRecords', case when v_refusal is null then p_other_form_dns_records end,
        'otherFormRefusal', v_refusal
      ) end
  );
end
$$;

revoke all on function staff_console.connect_own_domain(uuid, timestamptz, uuid, text, jsonb, boolean, text, jsonb, text)
  from public;
grant execute on function staff_console.connect_own_domain(uuid, timestamptz, uuid, text, jsonb, boolean, text, jsonb, text)
  to hoa_staff;

------------------------------------------------------------------------------
-- Checking an own domain
------------------------------------------------------------------------------

-- It gains what the check found of the other form, so it is replaced.
drop function staff_console.record_own_domain_check(uuid, timestamptz, uuid, text, boolean);

-- Records a check of the own domain's DNS with hosting, as before (D-239). The
-- other form's result, when it has one on hosting, is logged with it and
-- changes nothing else (D-240). Returns the event recorded, or null.
create function staff_console.record_own_domain_check(
  p_staff_id uuid,
  p_now timestamptz,
  p_association_id uuid,
  p_domain text,
  p_configured boolean,
  p_other_form_configured boolean default null
) returns public.own_domain_change
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text := staff_console.acting_staff_name(p_staff_id);
  v_current record;
  v_change public.own_domain_change;
  v_other text;
begin
  perform staff_console.refuse_if_left(p_association_id);
  select d.domain, d.configured, d.other_form, d.other_form_refusal into v_current
  from public.own_domain_current d where d.association_id = p_association_id;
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
  if v_current.other_form_refusal is null then
    v_other := v_current.other_form;
  end if;

  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values (
    p_association_id, p_now, 'staff', p_staff_id, v_staff_name, 'domain.check',
    jsonb_build_object('domain', v_current.domain, 'configured', p_configured, 'change', v_change)
      || case when v_other is null or p_other_form_configured is null then '{}'::jsonb
        else jsonb_build_object('otherForm', v_other, 'otherFormConfigured', p_other_form_configured) end
  );
  return v_change;
end
$$;

revoke all on function staff_console.record_own_domain_check(uuid, timestamptz, uuid, text, boolean, boolean) from public;
grant execute on function staff_console.record_own_domain_check(uuid, timestamptz, uuid, text, boolean, boolean)
  to hoa_staff;

------------------------------------------------------------------------------
-- Releasing an own domain, and leaving
------------------------------------------------------------------------------

-- Records an own domain released from hosting, with its other form: they serve
-- nothing from then on, and the subdomain serves the site again.
create or replace function staff_console.release_own_domain(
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
  v_current record;
begin
  perform staff_console.refuse_if_left(p_association_id);
  select d.domain, d.other_form, d.other_form_refusal into v_current
  from public.own_domain_current d where d.association_id = p_association_id;
  if v_current.domain is distinct from lower(btrim(p_domain)) then
    raise exception '% is not the Association''s own domain', p_domain using errcode = 'check_violation';
  end if;

  insert into public.own_domain_event (association_id, domain, change, occurred_at)
  values (p_association_id, v_current.domain, 'released', p_now);

  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values (
    p_association_id, p_now, 'staff', p_staff_id, v_staff_name, 'domain.release',
    jsonb_build_object('domain', v_current.domain)
      || case when v_current.other_form is not null and v_current.other_form_refusal is null
        then jsonb_build_object('otherForm', v_current.other_form) else '{}'::jsonb end
  );
end
$$;

-- Records that an Association has left Mercurius HOA, as before (D-071,
-- D-073); the log entry names the other form released with its own domain.
create or replace function staff_console.record_departure(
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
  v_domain record;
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

  select d.domain, case when d.other_form_refusal is null then d.other_form end as other_form into v_domain
  from public.own_domain_current d where d.association_id = p_association_id;
  if v_domain.domain is not null then
    insert into public.own_domain_event (association_id, domain, change, occurred_at)
    values (p_association_id, v_domain.domain, 'released', p_now);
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
      'releasedDomain', v_domain.domain
    ) || case when v_domain.other_form is not null
      then jsonb_build_object('releasedOtherForm', v_domain.other_form) else '{}'::jsonb end
  );
end
$$;

------------------------------------------------------------------------------
-- A demo reset moves the other form with the own domain (D-229)
------------------------------------------------------------------------------

create or replace function public.complete_demo_reset(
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

  -- So does its own domain, with its other form, if it has one: hosting serves
  -- them for the app, not for one Association, so only the records move.
  select d.domain, d.configured, d.dns_records, d.other_form, d.other_form_dns_records, d.other_form_refusal
  into v_domain
  from public.own_domain_current d where d.association_id = p_old;
  if v_domain.domain is not null then
    insert into public.own_domain_event (association_id, domain, change, occurred_at)
    values (p_old, v_domain.domain, 'released', p_now);
    insert into public.own_domain_event (
      association_id, domain, change, occurred_at, dns_records, other_form, other_form_dns_records, other_form_refusal
    )
    values (
      p_new, v_domain.domain, 'connected', p_now, v_domain.dns_records,
      v_domain.other_form, v_domain.other_form_dns_records, v_domain.other_form_refusal
    );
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

------------------------------------------------------------------------------
-- The Staff Console's views
------------------------------------------------------------------------------

-- The setup facts gain the own domain's other form: added, with its records,
-- or refused, with the reason.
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
  d.unconfigured_at as own_domain_unconfigured_at,
  d.other_form as own_domain_other_form,
  d.other_form_dns_records as own_domain_other_form_dns_records,
  d.other_form_refusal as own_domain_other_form_refusal
from public.association a
left join public.own_domain_current d on d.association_id = a.id
left join public.association_departure l on l.association_id = a.id
left join public.demo_archive x on x.association_id = a.id;
