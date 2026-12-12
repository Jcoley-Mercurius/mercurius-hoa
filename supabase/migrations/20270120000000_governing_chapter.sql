-- The Association records which Florida chapter governs it, and whether a
-- condominium contains timeshare units (D-258, D-259).
--
-- * The governing chapter is '720' (homeowners' association) or '718'
--   (condominium association). Every existing Association, Heron Reach among
--   them, becomes Chapter 720. Mercurius Staff choose it at setup: the Staff
--   Console's function takes it with no default. The column keeps '720' as its
--   default only for the fixtures that insert rows directly. The Manager can't
--   change it: changing it after launch is a separate staff action (#156).
-- * "Contains timeshare units" means something only for a condominium, so a
--   Chapter 720 Association always has it off. The Manager keeps it, beside the
--   declared count.

alter table public.association
  add column governing_chapter text not null default '720'
    check (governing_chapter in ('720', '718')),
  add column contains_timeshare_units boolean not null default false,
  add constraint association_timeshare_only_in_condominium
    check (governing_chapter = '718' or not contains_timeshare_units);

grant update (contains_timeshare_units) on public.association to hoa_app;

------------------------------------------------------------------------------
-- Creating an Association names its chapter
------------------------------------------------------------------------------

drop function staff_console.create_association(uuid, timestamptz, uuid, text, text, text, text, boolean);

create function staff_console.create_association(
  p_staff_id uuid,
  p_now timestamptz,
  p_association_id uuid,
  p_legal_name text,
  p_county text,
  p_time_zone text,
  p_subdomain text,
  p_demo boolean,
  p_governing_chapter text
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

  insert into public.association (id, created_at, legal_name, county, time_zone, subdomain, demo, governing_chapter)
  values (p_association_id, p_now, btrim(p_legal_name), p_county, p_time_zone, p_subdomain, p_demo, p_governing_chapter);

  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values (
    p_association_id, p_now, 'staff', p_staff_id, v_staff_name, 'association.create',
    jsonb_build_object(
      'legalName', btrim(p_legal_name), 'county', p_county, 'timeZone', p_time_zone,
      'subdomain', p_subdomain, 'demo', p_demo, 'governingChapter', p_governing_chapter
    )
  );
end
$$;

revoke all on function staff_console.create_association(uuid, timestamptz, uuid, text, text, text, text, boolean, text) from public;
grant execute on function staff_console.create_association(uuid, timestamptz, uuid, text, text, text, text, boolean, text) to hoa_staff;

------------------------------------------------------------------------------
-- The Staff Console sees the chapter as a setup fact (D-016 unchanged)
------------------------------------------------------------------------------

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
  d.other_form_refusal as own_domain_other_form_refusal,
  a.governing_chapter
from public.association a
left join public.own_domain_current d on d.association_id = a.id
left join public.association_departure l on l.association_id = a.id
left join public.demo_archive x on x.association_id = a.id;
