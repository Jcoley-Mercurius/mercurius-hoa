-- Owner Area access: owner invitations, access grants and the first-login banner
-- (D-018, D-057, D-059, D-060, D-062).
--
-- * One login per person (D-059). Access is granted to a person on the Roster: an
--   owner who is a person, or a named representative of an entity owner. Each such
--   person has at most one login with access.
-- * Access is never active without a recorded request (D-057): a grant carries the
--   invitation accepted and the ownership statement ticked, word for word.
-- * Whether a grant is active is never stored. It follows the Roster and is worked
--   out on every request (D-060).
-- * The address an invitation went to is access history: never the Roster's notice
--   e-mail and never consent (D-059, D-146).
-- * Nothing is deleted (D-060, D-122).

-- Lets an invitation or grant name a representative of its own Association.
alter table public.roster_representative
  add constraint roster_representative_in_association unique (association_id, id);

------------------------------------------------------------------------------
-- Owner invitations (D-057)
------------------------------------------------------------------------------

-- Insert-only. Re-inviting issues a new invitation for the same person on the
-- Roster; only the newest can be accepted, and only before it expires.
create table public.owner_invitation (
  id uuid primary key default gen_random_uuid(),
  association_id uuid not null references public.association (id),
  -- Who it is for: an owner who is a person, or an entity's representative.
  roster_owner_id uuid,
  roster_representative_id uuid,
  -- The address it went to (access history, D-146).
  email text not null check (email = lower(email) and email like '%_@_%'),
  -- SHA-256 of the link's token; the token itself is only ever in the e-mail.
  token_hash text not null unique,
  invited_at timestamptz not null,
  expires_at timestamptz not null check (expires_at > invited_at),
  -- Insertion order: breaks ties between invitations sent at the same instant.
  sequence bigint generated always as identity,
  unique (association_id, id),
  constraint owner_invitation_for_one_person check (num_nonnulls(roster_owner_id, roster_representative_id) = 1),
  foreign key (association_id, roster_owner_id) references public.roster_owner (association_id, id),
  foreign key (association_id, roster_representative_id)
    references public.roster_representative (association_id, id)
);

create index owner_invitation_by_owner
  on public.owner_invitation (association_id, roster_owner_id, invited_at desc, sequence desc);
create index owner_invitation_by_representative
  on public.owner_invitation (association_id, roster_representative_id, invited_at desc, sequence desc);

alter table public.owner_invitation enable row level security;

create policy owner_invitation_in_scope on public.owner_invitation
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.owner_invitation to hoa_app;

------------------------------------------------------------------------------
-- Owner Area access (D-059, D-060, D-062)
------------------------------------------------------------------------------

-- A person's login linked to the one person on the Roster it stands for. Whether
-- it gives access today depends on the Roster: see the Owner Area access module.
create table public.owner_access (
  id uuid primary key default gen_random_uuid(),
  association_id uuid not null references public.association (id),
  person_id uuid not null references people."user" (id),
  roster_owner_id uuid,
  roster_representative_id uuid,
  granted_at timestamptz not null,
  -- The written request (§ 720.303(4)(b)3, L-8): the invitation accepted and the
  -- ownership statement the person ticked, as shown to them. Access Requests
  -- (ticket 15) add the other way a request is recorded.
  invitation_id uuid unique,
  ownership_statement text check (btrim(ownership_statement) <> ''),
  -- When the person acknowledged the "don't share your login" banner (D-062).
  banner_acknowledged_at timestamptz check (banner_acknowledged_at >= granted_at),
  constraint owner_access_for_one_person check (num_nonnulls(roster_owner_id, roster_representative_id) = 1),
  constraint owner_access_has_recorded_request check (invitation_id is not null and ownership_statement is not null),
  foreign key (association_id, roster_owner_id) references public.roster_owner (association_id, id),
  foreign key (association_id, roster_representative_id)
    references public.roster_representative (association_id, id),
  foreign key (association_id, invitation_id) references public.owner_invitation (association_id, id)
);

-- One login per person on the Roster (D-059).
create unique index owner_access_one_login_per_owner
  on public.owner_access (roster_owner_id) where roster_owner_id is not null;
create unique index owner_access_one_login_per_representative
  on public.owner_access (roster_representative_id) where roster_representative_id is not null;
create index owner_access_by_person on public.owner_access (association_id, person_id);

alter table public.owner_access enable row level security;

create policy owner_access_in_scope on public.owner_access
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.owner_access to hoa_app;
grant update (banner_acknowledged_at) on public.owner_access to hoa_app;

------------------------------------------------------------------------------
-- As in the foundation: nothing here grants DELETE or TRUNCATE, and the API
-- roles hold nothing on these tables.
------------------------------------------------------------------------------

revoke delete, truncate on public.owner_invitation, public.owner_access from hoa_app;
revoke all on public.owner_invitation, public.owner_access from anon, authenticated, service_role;
