-- Referral Requests and the Staff Console's queue (D-102, D-103, D-109, D-114,
-- D-121).
--
-- * Mercurius Staff see nothing of a Bid Request until its Manager makes a
--   Referral Request, which can be made only while the Bid Request is Open, once
--   per Bid Request. The Manager ticks which scope documents to share and gives
--   the community's ZIP, the general location staff see with the county.
-- * The Manager may withdraw it with a reason, once. The withdrawal keeps the
--   scope as last shared, so staff go on seeing that rather than later edits.
-- * Mercurius Staff answer it with No Marketplace Vendor fits, with an optional
--   reason, through a staff_console function. Referrals come with a later ticket.
-- * Staff read a Referral Request only through staff_console.open_referral_request,
--   which logs each view as Mercurius activity. It reads one view holding only
--   the D-103 fields. Once the Bid Request is Contracted or Cancelled, that view
--   keeps only what identifies the request (D-103).
-- * Every table is insert-only, and read-only once the Association has left (D-073).

------------------------------------------------------------------------------
-- Referral Request (D-102)
------------------------------------------------------------------------------

-- A Bid Request's scope documents, by the Bid Request they are on, so a shared
-- document can be checked against the same Bid Request below.
alter table public.bid_request_document
  add constraint bid_request_document_on_request unique (association_id, bid_request_id, id);

create table public.referral_request (
  id uuid primary key,
  association_id uuid not null,
  -- One per Bid Request: a re-bid is a new Bid Request with its own (D-102).
  bid_request_id uuid not null unique,
  requested_at timestamptz not null,
  -- The Manager who made it, named as in the audit log.
  requested_by_id uuid not null,
  requested_by_name text not null check (btrim(requested_by_name) <> ''),
  -- The community's ZIP: with the county, the only location staff see (D-103).
  community_zip text not null check (community_zip ~ '^[0-9]{5}$'),

  foreign key (association_id, bid_request_id) references public.bid_request (association_id, id),
  unique (association_id, id),
  unique (association_id, bid_request_id, id)
);

create index referral_request_by_association on public.referral_request (association_id, requested_at desc);

alter table public.referral_request enable row level security;

create policy referral_request_in_scope on public.referral_request
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

-- Insert-only.
grant select, insert on public.referral_request to hoa_app;

------------------------------------------------------------------------------
-- The scope documents the Manager ticks as shareable (D-103)
------------------------------------------------------------------------------

create table public.referral_request_document (
  association_id uuid not null,
  bid_request_id uuid not null,
  referral_request_id uuid not null,
  bid_request_document_id uuid not null,

  primary key (referral_request_id, bid_request_document_id),
  -- The document is on the same Bid Request as the Referral Request.
  foreign key (association_id, bid_request_id, referral_request_id)
    references public.referral_request (association_id, bid_request_id, id),
  foreign key (association_id, bid_request_id, bid_request_document_id)
    references public.bid_request_document (association_id, bid_request_id, id)
);

alter table public.referral_request_document enable row level security;

create policy referral_request_document_in_scope on public.referral_request_document
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.referral_request_document to hoa_app;

------------------------------------------------------------------------------
-- Withdrawal (D-102): once, with a reason, keeping the scope as last shared
------------------------------------------------------------------------------

create table public.referral_request_withdrawal (
  referral_request_id uuid primary key,
  association_id uuid not null,
  withdrawn_at timestamptz not null,
  withdrawn_by_id uuid not null,
  withdrawn_by_name text not null check (btrim(withdrawn_by_name) <> ''),
  reason text not null check (btrim(reason) <> ''),

  -- The scope as staff saw it when it was withdrawn: they go on seeing this.
  shared_title text not null check (btrim(shared_title) <> ''),
  shared_scope text not null check (btrim(shared_scope) <> ''),
  shared_scope_lines text[] not null,
  shared_bid_due_on date not null,
  shared_desired_start_on date,

  foreign key (association_id, referral_request_id) references public.referral_request (association_id, id)
);

alter table public.referral_request_withdrawal enable row level security;

create policy referral_request_withdrawal_in_scope on public.referral_request_withdrawal
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.referral_request_withdrawal to hoa_app;

------------------------------------------------------------------------------
-- No Marketplace Vendor fits (D-109): staff's answer, once
------------------------------------------------------------------------------

-- Written only by the Staff Console's function; Managers read it.
create table public.referral_no_fit (
  referral_request_id uuid primary key,
  association_id uuid not null,
  answered_at timestamptz not null,
  staff_id uuid not null,
  staff_name text not null check (btrim(staff_name) <> ''),
  -- Optional, in plain words.
  reason text check (btrim(reason) <> ''),

  foreign key (association_id, referral_request_id) references public.referral_request (association_id, id)
);

alter table public.referral_no_fit enable row level security;

create policy referral_no_fit_in_scope on public.referral_no_fit
  for select to hoa_app
  using (association_id = public.current_association_id());

grant select on public.referral_no_fit to hoa_app;

------------------------------------------------------------------------------
-- Read-only once the Association has left (D-073), like every other record
------------------------------------------------------------------------------

create policy referral_request_not_read_only_insert on public.referral_request
  as restrictive for insert to hoa_app
  with check (not public.association_read_only(association_id));
create policy referral_request_document_not_read_only_insert on public.referral_request_document
  as restrictive for insert to hoa_app
  with check (not public.association_read_only(association_id));
create policy referral_request_withdrawal_not_read_only_insert on public.referral_request_withdrawal
  as restrictive for insert to hoa_app
  with check (not public.association_read_only(association_id));
-- Nothing updates them, but every such table carries both, so none can forget.
create policy referral_request_not_read_only_update on public.referral_request
  as restrictive for update to hoa_app
  using (not public.association_read_only(association_id))
  with check (not public.association_read_only(association_id));
create policy referral_request_document_not_read_only_update on public.referral_request_document
  as restrictive for update to hoa_app
  using (not public.association_read_only(association_id))
  with check (not public.association_read_only(association_id));
create policy referral_request_withdrawal_not_read_only_update on public.referral_request_withdrawal
  as restrictive for update to hoa_app
  using (not public.association_read_only(association_id))
  with check (not public.association_read_only(association_id));

revoke delete, truncate, update on public.referral_request, public.referral_request_document,
  public.referral_request_withdrawal, public.referral_no_fit from hoa_app;
revoke all on public.referral_request, public.referral_request_document,
  public.referral_request_withdrawal, public.referral_no_fit from anon, authenticated, service_role;

------------------------------------------------------------------------------
-- What Mercurius Staff see (D-103)
------------------------------------------------------------------------------

-- Each Referral Request with only the D-103 fields: the title, scope description,
-- bid due and desired start dates, the county and community ZIP, the Bid
-- Request's state and the Association's display name, and the request's own
-- facts. After a withdrawal, the scope as last shared. Once the Bid Request is
-- Contracted or Cancelled, only what identifies the request: staff then see only
-- their own Referrals (D-103). Never the street address, the Incumbent's contract
-- end, the competitive Bids answer, the Candidates or any Bid.
--
-- No grant: staff read it only through open_referral_request, which logs the view.
create view staff_console.referral_request as
select
  r.id,
  r.association_id,
  r.bid_request_id,
  coalesce(a.display_name, a.legal_name) as association_name,
  a.demo,
  coalesce(w.shared_title, b.title) as title,
  b.state::text as state,
  r.requested_at,
  w.withdrawn_at,
  w.reason as withdrawal_reason,
  n.answered_at as no_fit_at,
  n.reason as no_fit_reason,
  b.state in ('contracted', 'cancelled') as closed_out,
  case when b.state not in ('contracted', 'cancelled') then coalesce(w.shared_scope, b.scope) end as scope,
  case when b.state not in ('contracted', 'cancelled') then coalesce(w.shared_bid_due_on, b.bid_due_on) end as bid_due_on,
  case when b.state not in ('contracted', 'cancelled') then
    case when w.referral_request_id is null then b.desired_start_on else w.shared_desired_start_on end
  end as desired_start_on,
  case when b.state not in ('contracted', 'cancelled') then a.county end as county,
  case when b.state not in ('contracted', 'cancelled') then r.community_zip end as community_zip
from public.referral_request r
join public.bid_request b on b.id = r.bid_request_id
join public.association a on a.id = r.association_id
left join public.referral_request_withdrawal w on w.referral_request_id = r.id
left join public.referral_no_fit n on n.referral_request_id = r.id;

-- Its Scope Lines in order: as last shared after a withdrawal; none once closed out.
create view staff_console.referral_request_scope_line as
select r.id as referral_request_id, l.position::integer as position, l.description
from public.referral_request r
join public.bid_request b on b.id = r.bid_request_id
join public.scope_line l on l.bid_request_id = r.bid_request_id and l.position is not null
where b.state not in ('contracted', 'cancelled')
  and not exists (select 1 from public.referral_request_withdrawal w where w.referral_request_id = r.id)
union all
select r.id, s.position::integer, s.description
from public.referral_request r
join public.bid_request b on b.id = r.bid_request_id
join public.referral_request_withdrawal w on w.referral_request_id = r.id
cross join lateral unnest(w.shared_scope_lines) with ordinality as s (description, position)
where b.state not in ('contracted', 'cancelled');

-- The scope documents the Manager ticked as shareable: none once closed out.
create view staff_console.referral_request_document as
select
  r.id as referral_request_id,
  d.id as document_id,
  d.title,
  f.content_type,
  f.size_bytes
from public.referral_request r
join public.bid_request b on b.id = r.bid_request_id
join public.referral_request_document s on s.referral_request_id = r.id
join public.bid_request_document d on d.id = s.bid_request_document_id
join public.stored_file f on f.id = d.file_id
where b.state not in ('contracted', 'cancelled');

-- The queue (D-109): each Referral Request, with whether it is waiting, answered
-- or withdrawn. It names the request without opening it.
create view staff_console.referral_queue as
select
  v.id,
  v.association_id,
  v.association_name,
  v.demo,
  v.title,
  v.state,
  v.requested_at,
  v.bid_due_on,
  v.withdrawn_at,
  v.no_fit_at
from staff_console.referral_request v;

grant select on staff_console.referral_queue to hoa_staff;

------------------------------------------------------------------------------
-- The Staff Console's functions, each logging its Mercurius activity (D-114)
------------------------------------------------------------------------------

-- Opens one Referral Request: its D-103 fields, Scope Lines and shared documents,
-- as one JSON document. Logs the view.
create function staff_console.open_referral_request(p_staff_id uuid, p_now timestamptz, p_referral_request_id uuid)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text := staff_console.acting_staff_name(p_staff_id);
  v_request staff_console.referral_request;
begin
  select * into v_request from staff_console.referral_request v where v.id = p_referral_request_id;
  if v_request.id is null then
    raise exception 'There is no such Referral Request' using errcode = 'no_data_found';
  end if;

  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values (
    v_request.association_id, p_now, 'staff', p_staff_id, v_staff_name, 'referral_request.view',
    jsonb_build_object(
      'referralRequestId', v_request.id, 'bidRequestId', v_request.bid_request_id, 'title', v_request.title
    )
  );

  return to_jsonb(v_request)
    || jsonb_build_object(
      'scope_lines', coalesce((
        select jsonb_agg(l.description order by l.position)
        from staff_console.referral_request_scope_line l
        where l.referral_request_id = v_request.id
      ), '[]'::jsonb),
      'documents', coalesce((
        select jsonb_agg(
          jsonb_build_object('id', d.document_id, 'title', d.title, 'content_type', d.content_type, 'size_bytes', d.size_bytes)
          order by d.title, d.document_id
        )
        from staff_console.referral_request_document d
        where d.referral_request_id = v_request.id
      ), '[]'::jsonb)
    );
end
$$;

-- Opens one shared scope document: where it is kept, for the Staff Console to
-- serve it. Only a document ticked as shareable, before the Bid Request is
-- Contracted or Cancelled. Logs it.
create function staff_console.open_shared_document(
  p_staff_id uuid,
  p_now timestamptz,
  p_referral_request_id uuid,
  p_document_id uuid
) returns table (
  file_id uuid,
  association_id uuid,
  storage_key text,
  content_type text,
  size_bytes bigint,
  sha256 text,
  stored_at timestamptz,
  file_name text
)
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text := staff_console.acting_staff_name(p_staff_id);
  v_request staff_console.referral_request;
  v_title text;
  v_file public.stored_file;
begin
  select * into v_request from staff_console.referral_request v where v.id = p_referral_request_id;
  select d.title into v_title
  from staff_console.referral_request_document d
  where d.referral_request_id = p_referral_request_id and d.document_id = p_document_id;
  if v_request.id is null or v_title is null then
    raise exception 'That document isn''t shared on this Referral Request' using errcode = 'no_data_found';
  end if;
  select f.* into v_file
  from public.bid_request_document d
  join public.stored_file f on f.id = d.file_id
  where d.id = p_document_id;

  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values (
    v_request.association_id, p_now, 'staff', p_staff_id, v_staff_name, 'referral_request.open_document',
    jsonb_build_object(
      'referralRequestId', v_request.id, 'bidRequestId', v_request.bid_request_id, 'title', v_request.title,
      'documentId', p_document_id, 'documentTitle', v_title
    )
  );

  return query select v_file.id, v_file.association_id, v_file.storage_key, v_file.content_type,
    v_file.size_bytes, v_file.sha256, v_file.stored_at, v_file.file_name;
end
$$;

-- Answers a Referral Request with No Marketplace Vendor fits (D-109), with an
-- optional plain reason: once, while the Bid Request is Open and the request
-- hasn't been withdrawn.
create function staff_console.answer_no_fit(
  p_staff_id uuid,
  p_now timestamptz,
  p_referral_request_id uuid,
  p_reason text
) returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text := staff_console.acting_staff_name(p_staff_id);
  v_request staff_console.referral_request;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  select * into v_request from staff_console.referral_request v where v.id = p_referral_request_id;
  if v_request.id is null then
    raise exception 'There is no such Referral Request' using errcode = 'no_data_found';
  end if;
  if public.association_read_only(v_request.association_id) then
    raise exception 'This Association has left Mercurius HOA, so its records are read-only.' using errcode = 'check_violation';
  end if;
  if v_request.withdrawn_at is not null then
    raise exception 'The Manager withdrew this Referral Request' using errcode = 'check_violation';
  end if;
  if v_request.state <> 'open' then
    raise exception 'The Bid Request is no longer Open' using errcode = 'check_violation';
  end if;
  if v_request.no_fit_at is not null then
    raise exception 'This Referral Request is already answered' using errcode = 'unique_violation';
  end if;

  insert into public.referral_no_fit (referral_request_id, association_id, answered_at, staff_id, staff_name, reason)
  values (v_request.id, v_request.association_id, p_now, p_staff_id, v_staff_name, v_reason);

  insert into public.audit_log (association_id, occurred_at, actor_kind, actor_id, actor_name, command, detail)
  values (
    v_request.association_id, p_now, 'staff', p_staff_id, v_staff_name, 'referral_request.no_fit',
    jsonb_build_object(
      'referralRequestId', v_request.id, 'bidRequestId', v_request.bid_request_id, 'title', v_request.title,
      'reason', v_reason
    )
  );
end
$$;

revoke all on function staff_console.open_referral_request(uuid, timestamptz, uuid) from public;
revoke all on function staff_console.open_shared_document(uuid, timestamptz, uuid, uuid) from public;
revoke all on function staff_console.answer_no_fit(uuid, timestamptz, uuid, text) from public;

grant execute on function staff_console.open_referral_request(uuid, timestamptz, uuid) to hoa_staff;
grant execute on function staff_console.open_shared_document(uuid, timestamptz, uuid, uuid) to hoa_staff;
grant execute on function staff_console.answer_no_fit(uuid, timestamptz, uuid, text) to hoa_staff;

revoke all on staff_console.referral_request, staff_console.referral_request_scope_line,
  staff_console.referral_request_document from public, anon, authenticated, service_role, hoa_staff, hoa_app;
revoke all on staff_console.referral_queue from public, anon, authenticated, service_role, hoa_app;
