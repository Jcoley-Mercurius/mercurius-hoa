-- Access Requests (D-057, D-058, D-060, D-092, D-165).
--
-- * An Access Request is a Parcel Owner's written request for Owner Area access
--   (§ 720.303(4)(b)3, L-8). It arrives on the public form, with the ownership
--   statement ticked and kept word for word, or the Manager records one that came
--   on paper or by e-mail, with the original attached.
-- * The Manager grants it to one person on the Roster, refuses it with a reason,
--   or holds it awaiting a Roster update. Each decision is its own row; a request
--   is granted or refused at most once, and nothing follows that.
-- * A grant e-mails a set-up link: an owner invitation that names the request.
-- * Requests, decisions and invitations are kept (7 years; nothing is deleted in
--   the first release, D-060) and can never be Published (D-092).

------------------------------------------------------------------------------
-- Requests (D-057)
------------------------------------------------------------------------------

create type public.access_request_channel as enum ('online', 'paper', 'email');

-- Insert-only.
create table public.access_request (
  id uuid primary key default gen_random_uuid(),
  association_id uuid not null references public.association (id),
  channel public.access_request_channel not null,
  -- When it was recorded here, and the date it was received on the Association's
  -- calendar: the same day for the form; the day it arrived for paper or e-mail.
  recorded_at timestamptz not null,
  received_on date not null,
  -- What the requester gave.
  name text not null check (btrim(name) <> ''),
  property_address text not null check (btrim(property_address) <> ''),
  -- The e-mail to use for the login: access history, never the Roster's notice
  -- e-mail and never consent (D-059, D-146).
  email text not null check (email = lower(email) and email like '%_@_%'),
  telephone text check (btrim(telephone) <> ''),
  -- The form's ownership statement as shown and ticked; only for the form.
  statement text check (btrim(statement) <> ''),
  -- The original of a paper or e-mailed request, and the Manager who recorded it.
  file_id uuid,
  recorded_by_id uuid,
  recorded_by_name text check (btrim(recorded_by_name) <> ''),
  -- Insertion order: breaks ties between requests received the same day.
  sequence bigint generated always as identity,
  unique (association_id, id),
  constraint access_request_online_has_statement check ((channel = 'online') = (statement is not null)),
  constraint access_request_recorded_has_original check ((channel = 'online') = (file_id is null)),
  constraint access_request_recorded_by_manager
    check ((channel = 'online') = (recorded_by_id is null) and (recorded_by_id is null) = (recorded_by_name is null)),
  foreign key (association_id, file_id) references public.stored_file (association_id, id)
);

create index access_request_by_received
  on public.access_request (association_id, received_on, sequence);

alter table public.access_request enable row level security;

create policy access_request_in_scope on public.access_request
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.access_request to hoa_app;

------------------------------------------------------------------------------
-- Decisions (D-058)
------------------------------------------------------------------------------

create type public.access_request_outcome as enum ('granted', 'refused', 'held');

create type public.access_request_refusal as enum (
  'not_on_roster',
  'details_dont_match',
  'tenant_or_resident',
  'duplicate',
  'other'
);

-- Insert-only. A request's state is its latest decision, or waiting without one.
create table public.access_request_decision (
  id uuid primary key default gen_random_uuid(),
  association_id uuid not null references public.association (id),
  access_request_id uuid not null,
  decided_at timestamptz not null,
  decided_by_id uuid not null,
  decided_by_name text not null check (btrim(decided_by_name) <> ''),
  outcome public.access_request_outcome not null,
  -- Granted: the person on the Roster it was granted to.
  roster_owner_id uuid,
  roster_representative_id uuid,
  -- Refused: the reason, with the Manager's words ('other' needs them).
  refusal_reason public.access_request_refusal,
  refusal_detail text check (btrim(refusal_detail) <> ''),
  -- Held: the Manager's note, and the people on the Roster suggested then, as
  -- 'owner:<id>' or 'representative:<id>', so a new match can be told apart.
  hold_note text check (btrim(hold_note) <> ''),
  held_suggestions text[],
  sequence bigint generated always as identity,
  constraint access_request_decision_granted
    check ((outcome = 'granted') = (num_nonnulls(roster_owner_id, roster_representative_id) = 1)
      and num_nonnulls(roster_owner_id, roster_representative_id) <= 1),
  constraint access_request_decision_refused
    check ((outcome = 'refused') = (refusal_reason is not null)
      and (refusal_detail is null or outcome = 'refused')
      and (refusal_reason is distinct from 'other' or refusal_detail is not null)),
  constraint access_request_decision_held
    check ((outcome = 'held') = (hold_note is not null) and (outcome = 'held') = (held_suggestions is not null)),
  foreign key (association_id, access_request_id) references public.access_request (association_id, id),
  foreign key (association_id, roster_owner_id) references public.roster_owner (association_id, id),
  foreign key (association_id, roster_representative_id)
    references public.roster_representative (association_id, id)
);

-- Granted or refused once, at most.
create unique index access_request_decided_once
  on public.access_request_decision (access_request_id) where outcome in ('granted', 'refused');
create index access_request_decision_by_request
  on public.access_request_decision (association_id, access_request_id, decided_at desc, sequence desc);

alter table public.access_request_decision enable row level security;

create policy access_request_decision_in_scope on public.access_request_decision
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.access_request_decision to hoa_app;

------------------------------------------------------------------------------
-- The set-up link a grant e-mails is an owner invitation naming the request.
------------------------------------------------------------------------------

alter table public.owner_invitation
  add column access_request_id uuid,
  add constraint owner_invitation_access_request
    foreign key (association_id, access_request_id) references public.access_request (association_id, id);

------------------------------------------------------------------------------
-- As in the foundation: nothing here grants DELETE or TRUNCATE, and the API
-- roles hold nothing on these tables.
------------------------------------------------------------------------------

revoke delete, truncate on public.access_request, public.access_request_decision from hoa_app;
revoke all on public.access_request, public.access_request_decision from anon, authenticated, service_role;
