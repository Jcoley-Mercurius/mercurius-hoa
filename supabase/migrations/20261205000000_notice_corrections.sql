-- Notice corrections, withdrawal and related Notices (D-011, D-075, D-081).
--
-- * A correction needs no new table: it is the next insert-only notice_version,
--   published from the working copy once it has been changed. Every earlier
--   version, and so the original publish time, stays.
-- * A withdrawal is its own insert-only record with the stated reason. A Notice
--   is withdrawn at most once, and nothing undoes it.
-- * A Notice may name one related Notice of the same Association. The working
--   copy holds the link and each version records the link it published, so
--   changing it on a published Notice is a correction like any other.

------------------------------------------------------------------------------
-- Related Notices (D-075)
------------------------------------------------------------------------------

alter table public.notice
  add column related_notice_id uuid,
  add constraint notice_related_in_association
    foreign key (association_id, related_notice_id) references public.notice (association_id, id),
  add constraint notice_not_related_to_itself check (related_notice_id <> id);

grant update (related_notice_id) on public.notice to hoa_app;

alter table public.notice_version
  add column related_notice_id uuid,
  add constraint notice_version_related_in_association
    foreign key (association_id, related_notice_id) references public.notice (association_id, id),
  add constraint notice_version_not_related_to_itself check (related_notice_id <> notice_id);

------------------------------------------------------------------------------
-- Withdrawal (D-011, D-081): insert-only, with a reason
------------------------------------------------------------------------------

create table public.notice_withdrawal (
  association_id uuid not null,
  -- One withdrawal per Notice.
  notice_id uuid primary key,
  withdrawn_at timestamptz not null,
  -- Who withdrew it. Kept in the Workspace; the Notices Page shows only the date and reason.
  withdrawn_by_id uuid not null,
  withdrawn_by_name text not null check (btrim(withdrawn_by_name) <> ''),
  reason text not null check (btrim(reason) <> ''),

  foreign key (association_id, notice_id) references public.notice (association_id, id)
);

alter table public.notice_withdrawal enable row level security;

create policy notice_withdrawal_in_scope on public.notice_withdrawal
  for all to hoa_app
  using (association_id = public.current_association_id())
  with check (association_id = public.current_association_id());

grant select, insert on public.notice_withdrawal to hoa_app;

revoke delete, truncate on public.notice_withdrawal from hoa_app;
revoke all on public.notice_withdrawal from anon, authenticated, service_role;
