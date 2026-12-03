-- The Roster: Parcels, their owners and entity representatives (D-056, D-059,
-- D-060, D-061, D-122).
--
-- * A Parcel is matched on its parcel identification, ignoring case and spaces,
--   and an owner on their name, ignoring case and extra spaces, as the CSV diff
--   matches them. Each is on the Roster once.
-- * Nothing is deleted. A Parcel taken off keeps its row with the time it went;
--   an owner's hold on a Parcel and a representative's role end with a time; an
--   owner who holds nothing stays on record. Who changed what, and when, is in
--   the audit log.
-- * A notice e-mail is held only with its consent date and source (D-061).
-- * The audit log never holds a Roster e-mail address or telephone number: a
--   guard refuses any Roster command's entry that contains one (D-061, D-122).

------------------------------------------------------------------------------
-- Parcels (D-056)
------------------------------------------------------------------------------

create table public.roster_parcel (
  id uuid primary key,
  association_id uuid not null references public.association (id),
  created_at timestamptz not null,
  parcel_identification text not null check (btrim(parcel_identification) <> ''),
  property_address text not null check (btrim(property_address) <> ''),
  -- When it was taken off the Roster; null while it is on. One that comes back is put back.
  removed_at timestamptz,
  unique (association_id, id)
);

create unique index roster_parcel_identification_once
  on public.roster_parcel (association_id, upper(regexp_replace(parcel_identification, '\s', '', 'g')));

alter table public.roster_parcel enable row level security;

create policy roster_parcel_in_scope on public.roster_parcel
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.roster_parcel to hoa_app;
grant update (parcel_identification, property_address, removed_at) on public.roster_parcel to hoa_app;

------------------------------------------------------------------------------
-- Owners (D-056, D-059, D-061)
------------------------------------------------------------------------------

create table public.roster_owner (
  id uuid primary key,
  association_id uuid not null references public.association (id),
  created_at timestamptz not null,
  -- A person, or an entity such as an LLC, trust or estate (it then has representatives).
  name text not null check (btrim(name) <> ''),
  mailing_address text not null check (btrim(mailing_address) <> ''),
  -- The notice e-mail, held only with the date and source of the signed consent.
  notice_email text check (notice_email like '%_@_%'),
  email_consented_on date,
  email_consent_source text check (btrim(email_consent_source) <> ''),
  telephone text check (btrim(telephone) <> ''),
  constraint notice_email_needs_consent
    check (notice_email is null or (email_consented_on is not null and email_consent_source is not null)),
  unique (association_id, id)
);

create unique index roster_owner_name_once
  on public.roster_owner (association_id, lower(regexp_replace(btrim(name), '\s+', ' ', 'g')));

alter table public.roster_owner enable row level security;

create policy roster_owner_in_scope on public.roster_owner
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.roster_owner to hoa_app;
grant update (
  name, mailing_address, notice_email, email_consented_on, email_consent_source, telephone
) on public.roster_owner to hoa_app;

------------------------------------------------------------------------------
-- An entity owner's named individuals, each with a stated basis (D-059)
------------------------------------------------------------------------------

create table public.roster_representative (
  id uuid primary key,
  association_id uuid not null,
  owner_id uuid not null,
  added_at timestamptz not null,
  name text not null check (btrim(name) <> ''),
  -- Managing member, trustee, personal representative and the like.
  basis text not null check (btrim(basis) <> ''),
  ended_at timestamptz check (ended_at >= added_at),
  -- Insertion order: keeps representatives added at the same instant in the order given.
  sequence bigint generated always as identity,
  foreign key (association_id, owner_id) references public.roster_owner (association_id, id)
);

create unique index roster_representative_current_once
  on public.roster_representative (owner_id, lower(regexp_replace(btrim(name), '\s+', ' ', 'g')))
  where ended_at is null;

alter table public.roster_representative enable row level security;

create policy roster_representative_in_scope on public.roster_representative
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.roster_representative to hoa_app;
grant update (basis, ended_at) on public.roster_representative to hoa_app;

------------------------------------------------------------------------------
-- Who holds which Parcel (D-056, D-060)
------------------------------------------------------------------------------

-- An owner's hold on a Parcel, from when it was recorded until it ends. Access
-- follows the holds that haven't ended (D-060).
create table public.roster_holding (
  id uuid primary key,
  association_id uuid not null,
  parcel_id uuid not null,
  owner_id uuid not null,
  started_at timestamptz not null,
  ended_at timestamptz check (ended_at >= started_at),
  -- Insertion order: keeps joint owners recorded at the same instant in the order given.
  sequence bigint generated always as identity,
  foreign key (association_id, parcel_id) references public.roster_parcel (association_id, id),
  foreign key (association_id, owner_id) references public.roster_owner (association_id, id)
);

create unique index roster_holding_current_once
  on public.roster_holding (parcel_id, owner_id) where ended_at is null;
create index roster_holding_by_owner on public.roster_holding (owner_id) where ended_at is null;

alter table public.roster_holding enable row level security;

create policy roster_holding_in_scope on public.roster_holding
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.roster_holding to hoa_app;
grant update (ended_at) on public.roster_holding to hoa_app;

------------------------------------------------------------------------------
-- The audit log holds no Roster contact values (D-061, D-122)
------------------------------------------------------------------------------

-- The Roster commands record that an e-mail or telephone changed, never the
-- value. This guard stands behind them: a Roster command's entry containing any
-- of its Association's Roster e-mail addresses or telephone numbers is refused,
-- and the change it records with it. Other commands' entries are left alone: a
-- Vendor's or the Management Firm's number may rightly be the same as an
-- owner's, and Roster contact values reach the log only through Roster commands.
create function public.refuse_roster_contacts_in_audit() returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
begin
  if new.association_id is not null and new.command like 'roster.%' and exists (
    select 1
    from public.roster_owner o
    where o.association_id = new.association_id
      and (
        (o.notice_email is not null and strpos(lower(new.detail::text), lower(o.notice_email)) > 0)
        or (o.telephone is not null and strpos(new.detail::text, o.telephone) > 0)
      )
  ) then
    raise exception 'An audit entry may not hold a Roster e-mail address or telephone number'
      using errcode = 'check_violation';
  end if;
  return new;
end
$$;

revoke all on function public.refuse_roster_contacts_in_audit() from public;

create trigger audit_log_holds_no_roster_contacts
  before insert on public.audit_log
  for each row execute function public.refuse_roster_contacts_in_audit();

------------------------------------------------------------------------------
-- As in the foundation: nothing here grants DELETE or TRUNCATE, and the API
-- roles hold nothing on these tables.
------------------------------------------------------------------------------

revoke delete, truncate on public.roster_parcel, public.roster_owner, public.roster_representative,
  public.roster_holding from hoa_app;
revoke all on public.roster_parcel, public.roster_owner, public.roster_representative, public.roster_holding
  from anon, authenticated, service_role;
