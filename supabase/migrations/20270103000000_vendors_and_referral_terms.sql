-- Mercurius-side Vendor records and Referral Terms (D-104, D-112, D-120, D-121,
-- D-122, D-152).
--
-- * A schema of its own, mercurius, holds cross-Association Mercurius data. The
--   Workspace role (hoa_app) holds nothing on it, not even usage, so it can't
--   read a row. The Staff Console role (hoa_staff) reads it, and writes only
--   through staff_console functions, each of which writes its entry in
--   mercurius.audit_log in the same transaction.
-- * One Vendor record per Marketplace Vendor, by Marketplace ID. Its copied
--   details are kept as versions: a change is a new version.
-- * Referral Terms versions (document, label, effective date, rate) and
--   acceptances (version, date, signer's name and title, method, file, staff
--   member) are insert-only. A mistaken acceptance is corrected by a new entry
--   with a reason, which replaces it; the mistaken one stays.
-- * Demo Vendors (DEMO-nnnn) and demo Referral Terms are flagged. A demo Vendor
--   accepts only demo terms, and a real one only real terms. Only the demo seed
--   makes them, through staff functions the Workspace role may call, which make
--   nothing but demo rows (D-152).
-- * Every table here is insert-only for everyone, the database owner included.

create schema mercurius;

grant usage on schema mercurius to hoa_staff;

alter default privileges for role postgres in schema mercurius
  revoke all on tables from anon, authenticated, service_role, public;
alter default privileges for role postgres in schema mercurius
  revoke all on functions from anon, authenticated, service_role, public;

-- Nothing here is ever changed or deleted.
create function mercurius.refuse_change() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  raise exception 'Mercurius-side records are never changed or deleted; a change is a new entry'
    using errcode = 'insufficient_privilege';
end
$$;

revoke all on function mercurius.refuse_change() from public;

-- Mercurius's own calendar day: US Eastern, where Mercurius works.
create function mercurius.today(p_now timestamptz) returns date
  language sql stable
  set search_path = ''
as $$
  select (p_now at time zone 'America/New_York')::date
$$;

revoke all on function mercurius.today(timestamptz) from public;

------------------------------------------------------------------------------
-- Files: a Referral Terms document, a signed acceptance
------------------------------------------------------------------------------

-- Kept in the records bucket under mercurius/, never under an Association's key.
create table mercurius.stored_file (
  id uuid primary key,
  storage_key text not null unique check (storage_key = 'mercurius/' || id::text),
  content_type text not null check (btrim(content_type) <> ''),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 52428800),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  stored_at timestamptz not null,
  file_name text check (file_name is null or (btrim(file_name) <> '' and length(file_name) <= 255))
);

------------------------------------------------------------------------------
-- Vendor records (D-104)
------------------------------------------------------------------------------

create table mercurius.vendor (
  id uuid primary key,
  -- The Vendor's ID on Mercurius Marketplace, as staff typed it; never changed.
  marketplace_id text not null
    check (marketplace_id = btrim(marketplace_id) and marketplace_id <> '' and length(marketplace_id) <= 64),
  -- A demo Vendor's Marketplace ID is DEMO-nnnn, and only a demo Vendor's is (D-152).
  demo boolean not null,
  created_at timestamptz not null,
  created_by_id uuid not null,
  created_by_name text not null check (btrim(created_by_name) <> ''),

  check (demo = (marketplace_id ~* '^DEMO-[0-9]{4}$')),
  unique (id, demo)
);

-- One record per Marketplace Vendor.
create unique index vendor_by_marketplace_id on mercurius.vendor (upper(marketplace_id));

-- The details copied from Marketplace, as versions: the latest is current.
create table mercurius.vendor_details (
  id bigint generated always as identity primary key,
  vendor_id uuid not null references mercurius.vendor (id),
  recorded_at timestamptz not null,
  staff_id uuid not null,
  staff_name text not null check (btrim(staff_name) <> ''),
  business_name text not null check (btrim(business_name) <> ''),
  contact_name text not null check (btrim(contact_name) <> ''),
  email text not null check (email = lower(btrim(email)) and email like '%_@_%'),
  phone text not null check (btrim(phone) <> ''),
  website text check (website is null or btrim(website) <> ''),
  -- The services the Vendor offers, in plain words.
  services text not null check (btrim(services) <> '')
);

create index vendor_details_by_vendor on mercurius.vendor_details (vendor_id, id desc);

-- Each Vendor with its current details.
create view mercurius.current_vendor as
select
  v.id,
  v.marketplace_id,
  v.demo,
  v.created_at,
  d.business_name,
  d.contact_name,
  d.email,
  d.phone,
  d.website,
  d.services,
  d.recorded_at as details_recorded_at
from mercurius.vendor v
join lateral (
  select * from mercurius.vendor_details d where d.vendor_id = v.id order by d.id desc limit 1
) d on true;

------------------------------------------------------------------------------
-- Referral Terms versions (D-112)
------------------------------------------------------------------------------

create table mercurius.referral_terms (
  id uuid primary key,
  demo boolean not null,
  label text not null check (label = btrim(label) and label <> '' and length(label) <= 120),
  effective_on date not null,
  -- The Referral Fee rate, in hundredths of a percent: 500 is 5%.
  rate_basis_points integer not null check (rate_basis_points between 1 and 10000),
  document_file_id uuid not null unique references mercurius.stored_file (id),
  published_at timestamptz not null,
  staff_id uuid not null,
  staff_name text not null check (btrim(staff_name) <> ''),

  unique (id, demo)
);

-- A label names one version among the real ones, and one among the demo ones.
create unique index referral_terms_by_label on mercurius.referral_terms (demo, lower(label));

------------------------------------------------------------------------------
-- Acceptances (D-112): never edited; a correction is a new entry with a reason
------------------------------------------------------------------------------

create table mercurius.referral_terms_acceptance (
  id uuid primary key,
  vendor_id uuid not null,
  demo boolean not null,
  terms_id uuid not null,
  -- The day the Vendor accepted, by its signature or e-mail.
  accepted_on date not null,
  signer_name text not null check (btrim(signer_name) <> ''),
  signer_title text not null check (btrim(signer_title) <> ''),
  method text not null check (method in ('electronic_signature', 'signed_copy', 'email')),
  file_id uuid not null references mercurius.stored_file (id),
  recorded_at timestamptz not null,
  staff_id uuid not null,
  staff_name text not null check (btrim(staff_name) <> ''),
  -- A correction names the entry it replaces, with the reason.
  corrects_id uuid unique,
  correction_reason text check (correction_reason is null or btrim(correction_reason) <> ''),

  check ((corrects_id is null) = (correction_reason is null)),
  -- A demo Vendor accepts only demo terms, and a real one only real terms.
  foreign key (vendor_id, demo) references mercurius.vendor (id, demo),
  foreign key (terms_id, demo) references mercurius.referral_terms (id, demo),
  -- A correction stays with the same Vendor.
  unique (id, vendor_id),
  foreign key (corrects_id, vendor_id) references mercurius.referral_terms_acceptance (id, vendor_id)
);

create index referral_terms_acceptance_by_vendor on mercurius.referral_terms_acceptance (vendor_id, recorded_at desc);

------------------------------------------------------------------------------
-- The Mercurius-side audit log: every change here, never an Association's
-- Mercurius activity (D-114), and out of the Workspace role's reach
------------------------------------------------------------------------------

create table mercurius.audit_log (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null,
  actor_id uuid not null,
  actor_name text not null check (btrim(actor_name) <> ''),
  command text not null check (btrim(command) <> ''),
  detail jsonb not null default '{}'::jsonb
);

create index mercurius_audit_log_by_time on mercurius.audit_log (occurred_at, id);

------------------------------------------------------------------------------
-- Insert-only for everyone
------------------------------------------------------------------------------

create trigger stored_file_insert_only before update or delete on mercurius.stored_file
  for each row execute function mercurius.refuse_change();
create trigger vendor_insert_only before update or delete on mercurius.vendor
  for each row execute function mercurius.refuse_change();
create trigger vendor_details_insert_only before update or delete on mercurius.vendor_details
  for each row execute function mercurius.refuse_change();
create trigger referral_terms_insert_only before update or delete on mercurius.referral_terms
  for each row execute function mercurius.refuse_change();
create trigger referral_terms_acceptance_insert_only before update or delete on mercurius.referral_terms_acceptance
  for each row execute function mercurius.refuse_change();
create trigger audit_log_insert_only before update or delete on mercurius.audit_log
  for each row execute function mercurius.refuse_change();

create trigger stored_file_never_truncated before truncate on mercurius.stored_file
  for each statement execute function mercurius.refuse_change();
create trigger vendor_never_truncated before truncate on mercurius.vendor
  for each statement execute function mercurius.refuse_change();
create trigger vendor_details_never_truncated before truncate on mercurius.vendor_details
  for each statement execute function mercurius.refuse_change();
create trigger referral_terms_never_truncated before truncate on mercurius.referral_terms
  for each statement execute function mercurius.refuse_change();
create trigger referral_terms_acceptance_never_truncated before truncate on mercurius.referral_terms_acceptance
  for each statement execute function mercurius.refuse_change();
create trigger audit_log_never_truncated before truncate on mercurius.audit_log
  for each statement execute function mercurius.refuse_change();

------------------------------------------------------------------------------
-- Shared steps for the functions below (not callable by any app role)
------------------------------------------------------------------------------

-- Records a kept file from its JSON description: id, storageKey, contentType,
-- sizeBytes, sha256 and fileName, as the file store returns them.
create function mercurius.record_file(p_file jsonb, p_now timestamptz) returns uuid
  language plpgsql
  set search_path = ''
as $$
declare
  v_id uuid := (p_file ->> 'id')::uuid;
begin
  insert into mercurius.stored_file (id, storage_key, content_type, size_bytes, sha256, stored_at, file_name)
  values (
    v_id, p_file ->> 'storageKey', p_file ->> 'contentType', (p_file ->> 'sizeBytes')::bigint,
    p_file ->> 'sha256', p_now, nullif(btrim(coalesce(p_file ->> 'fileName', '')), '')
  );
  return v_id;
end
$$;

create function mercurius.log(p_now timestamptz, p_actor_id uuid, p_actor_name text, p_command text, p_detail jsonb)
  returns void
  language sql
  set search_path = ''
as $$
  insert into mercurius.audit_log (occurred_at, actor_id, actor_name, command, detail)
  values (p_now, p_actor_id, p_actor_name, p_command, p_detail)
$$;

create function mercurius.insert_vendor_details(
  p_vendor_id uuid,
  p_now timestamptz,
  p_staff_id uuid,
  p_staff_name text,
  p_details jsonb
) returns void
  language sql
  set search_path = ''
as $$
  insert into mercurius.vendor_details (
    vendor_id, recorded_at, staff_id, staff_name, business_name, contact_name, email, phone, website, services
  )
  values (
    p_vendor_id, p_now, p_staff_id, p_staff_name,
    btrim(p_details ->> 'businessName'), btrim(p_details ->> 'contactName'), lower(btrim(p_details ->> 'email')),
    btrim(p_details ->> 'phone'), nullif(btrim(coalesce(p_details ->> 'website', '')), ''),
    btrim(p_details ->> 'services')
  )
$$;

-- The details as the audit log records them.
create function mercurius.details_detail(p_vendor_id uuid) returns jsonb
  language sql stable
  set search_path = ''
as $$
  select jsonb_build_object(
    'vendorId', v.id, 'marketplaceId', v.marketplace_id, 'businessName', v.business_name,
    'contactName', v.contact_name, 'email', v.email, 'phone', v.phone, 'website', v.website, 'services', v.services
  )
  from mercurius.current_vendor v
  where v.id = p_vendor_id
$$;

create function mercurius.insert_acceptance(
  p_acceptance_id uuid,
  p_vendor_id uuid,
  p_demo boolean,
  p_now timestamptz,
  p_staff_id uuid,
  p_staff_name text,
  p_acceptance jsonb,
  p_file_id uuid,
  p_corrects_id uuid,
  p_reason text
) returns jsonb
  language plpgsql
  set search_path = ''
as $$
declare
  v_accepted_on date := (p_acceptance ->> 'acceptedOn')::date;
  v_terms_label text;
begin
  if v_accepted_on > mercurius.today(p_now) then
    raise exception 'The day the Vendor accepted can''t be in the future' using errcode = 'check_violation';
  end if;
  select t.label into v_terms_label from mercurius.referral_terms t where t.id = (p_acceptance ->> 'termsId')::uuid;

  insert into mercurius.referral_terms_acceptance (
    id, vendor_id, demo, terms_id, accepted_on, signer_name, signer_title, method, file_id,
    recorded_at, staff_id, staff_name, corrects_id, correction_reason
  )
  values (
    p_acceptance_id, p_vendor_id, p_demo, (p_acceptance ->> 'termsId')::uuid, v_accepted_on,
    btrim(p_acceptance ->> 'signerName'), btrim(p_acceptance ->> 'signerTitle'), p_acceptance ->> 'method', p_file_id,
    p_now, p_staff_id, p_staff_name, p_corrects_id, nullif(btrim(coalesce(p_reason, '')), '')
  );

  return jsonb_build_object(
    'acceptanceId', p_acceptance_id, 'vendorId', p_vendor_id, 'termsId', p_acceptance ->> 'termsId',
    'termsLabel', v_terms_label, 'acceptedOn', v_accepted_on, 'signerName', btrim(p_acceptance ->> 'signerName'),
    'signerTitle', btrim(p_acceptance ->> 'signerTitle'), 'method', p_acceptance ->> 'method', 'fileId', p_file_id
  );
end
$$;

revoke all on function mercurius.record_file(jsonb, timestamptz) from public;
revoke all on function mercurius.log(timestamptz, uuid, text, text, jsonb) from public;
revoke all on function mercurius.insert_vendor_details(uuid, timestamptz, uuid, text, jsonb) from public;
revoke all on function mercurius.details_detail(uuid) from public;
revoke all on function mercurius.insert_acceptance(uuid, uuid, boolean, timestamptz, uuid, text, jsonb, uuid, uuid, text) from public;

------------------------------------------------------------------------------
-- The Staff Console's functions: every write, each with its audit entry
------------------------------------------------------------------------------

-- Refuses a change to a demo Vendor: only the demo seed keeps those (D-152).
create function mercurius.real_vendor(p_vendor_id uuid) returns mercurius.vendor
  language plpgsql stable
  set search_path = ''
as $$
declare
  v_vendor mercurius.vendor;
begin
  select * into v_vendor from mercurius.vendor v where v.id = p_vendor_id;
  if v_vendor.id is null then
    raise exception 'There is no such Vendor' using errcode = 'no_data_found';
  end if;
  if v_vendor.demo then
    raise exception 'Demo Vendors are kept by the demo seed, not in the Staff Console' using errcode = 'check_violation';
  end if;
  return v_vendor;
end
$$;

revoke all on function mercurius.real_vendor(uuid) from public;

-- Adds a Vendor record for a Marketplace Vendor (D-104), with its first details.
-- p_details holds businessName, contactName, email, phone, website and services.
create function staff_console.add_vendor(
  p_staff_id uuid,
  p_now timestamptz,
  p_vendor_id uuid,
  p_marketplace_id text,
  p_details jsonb
) returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text := staff_console.acting_staff_name(p_staff_id);
begin
  -- A DEMO-nnnn ID is refused by the table's check: only the seed makes demo Vendors.
  insert into mercurius.vendor (id, marketplace_id, demo, created_at, created_by_id, created_by_name)
  values (p_vendor_id, btrim(p_marketplace_id), false, p_now, p_staff_id, v_staff_name);
  perform mercurius.insert_vendor_details(p_vendor_id, p_now, p_staff_id, v_staff_name, p_details);
  perform mercurius.log(p_now, p_staff_id, v_staff_name, 'vendor.add', mercurius.details_detail(p_vendor_id));
end
$$;

-- Records a Vendor's changed details as a new version. Refuses a change that changes nothing.
create function staff_console.edit_vendor_details(
  p_staff_id uuid,
  p_now timestamptz,
  p_vendor_id uuid,
  p_details jsonb
) returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text := staff_console.acting_staff_name(p_staff_id);
  v_vendor mercurius.vendor := mercurius.real_vendor(p_vendor_id);
  v_before jsonb := mercurius.details_detail(v_vendor.id);
  v_after jsonb;
begin
  -- One edit at a time per Vendor, so "nothing changed" is judged against the latest.
  perform pg_advisory_xact_lock(hashtext('mercurius-hoa vendor ' || v_vendor.id::text));
  v_before := mercurius.details_detail(v_vendor.id);
  perform mercurius.insert_vendor_details(v_vendor.id, p_now, p_staff_id, v_staff_name, p_details);
  v_after := mercurius.details_detail(v_vendor.id);
  if v_after = v_before then
    raise exception 'Nothing has changed' using errcode = 'check_violation';
  end if;
  perform mercurius.log(p_now, p_staff_id, v_staff_name, 'vendor.edit_details', v_after);
end
$$;

-- Publishes a Referral Terms version (D-112): its label, effective date (not
-- before today), rate and document. A version is never changed.
create function staff_console.publish_referral_terms(
  p_staff_id uuid,
  p_now timestamptz,
  p_terms_id uuid,
  p_label text,
  p_effective_on date,
  p_rate_basis_points integer,
  p_document jsonb
) returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text := staff_console.acting_staff_name(p_staff_id);
  v_file_id uuid;
begin
  if p_effective_on < mercurius.today(p_now) then
    raise exception 'The effective date can''t be before today' using errcode = 'check_violation';
  end if;
  v_file_id := mercurius.record_file(p_document, p_now);
  insert into mercurius.referral_terms (
    id, demo, label, effective_on, rate_basis_points, document_file_id, published_at, staff_id, staff_name
  )
  values (p_terms_id, false, btrim(p_label), p_effective_on, p_rate_basis_points, v_file_id, p_now, p_staff_id, v_staff_name);
  perform mercurius.log(
    p_now, p_staff_id, v_staff_name, 'referral_terms.publish',
    jsonb_build_object(
      'termsId', p_terms_id, 'label', btrim(p_label), 'effectiveOn', p_effective_on,
      'rateBasisPoints', p_rate_basis_points, 'documentFileId', v_file_id
    )
  );
end
$$;

-- Records a Vendor's acceptance of a Referral Terms version (D-112). p_acceptance
-- holds termsId, acceptedOn, signerName, signerTitle and method; p_file is the
-- signed copy or e-mail, as the file store kept it.
create function staff_console.record_terms_acceptance(
  p_staff_id uuid,
  p_now timestamptz,
  p_acceptance_id uuid,
  p_vendor_id uuid,
  p_acceptance jsonb,
  p_file jsonb
) returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text := staff_console.acting_staff_name(p_staff_id);
  v_vendor mercurius.vendor := mercurius.real_vendor(p_vendor_id);
  v_detail jsonb;
begin
  v_detail := mercurius.insert_acceptance(
    p_acceptance_id, v_vendor.id, false, p_now, p_staff_id, v_staff_name, p_acceptance,
    mercurius.record_file(p_file, p_now), null, null
  );
  perform mercurius.log(p_now, p_staff_id, v_staff_name, 'referral_terms.record_acceptance', v_detail);
end
$$;

-- Corrects an acceptance with a new entry and a reason (D-112). The entry it
-- replaces stays; only an entry not already corrected can be. p_file is a new
-- file, or null to keep the corrected entry's.
create function staff_console.correct_terms_acceptance(
  p_staff_id uuid,
  p_now timestamptz,
  p_acceptance_id uuid,
  p_corrects_id uuid,
  p_acceptance jsonb,
  p_file jsonb,
  p_reason text
) returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text := staff_console.acting_staff_name(p_staff_id);
  v_corrected mercurius.referral_terms_acceptance;
  v_vendor mercurius.vendor;
  v_file_id uuid;
  v_detail jsonb;
begin
  select * into v_corrected from mercurius.referral_terms_acceptance a where a.id = p_corrects_id;
  if v_corrected.id is null then
    raise exception 'There is no such acceptance' using errcode = 'no_data_found';
  end if;
  v_vendor := mercurius.real_vendor(v_corrected.vendor_id);
  if nullif(btrim(coalesce(p_reason, '')), '') is null then
    raise exception 'Say why the acceptance is being corrected' using errcode = 'check_violation';
  end if;
  v_file_id := case when p_file is null then v_corrected.file_id else mercurius.record_file(p_file, p_now) end;

  -- A second correction of the same entry is refused by corrects_id's uniqueness.
  v_detail := mercurius.insert_acceptance(
    p_acceptance_id, v_vendor.id, false, p_now, p_staff_id, v_staff_name, p_acceptance,
    v_file_id, v_corrected.id, p_reason
  );
  perform mercurius.log(
    p_now, p_staff_id, v_staff_name, 'referral_terms.correct_acceptance',
    v_detail || jsonb_build_object('correctsId', v_corrected.id, 'reason', btrim(p_reason))
  );
end
$$;

revoke all on function staff_console.add_vendor(uuid, timestamptz, uuid, text, jsonb) from public;
revoke all on function staff_console.edit_vendor_details(uuid, timestamptz, uuid, jsonb) from public;
revoke all on function staff_console.publish_referral_terms(uuid, timestamptz, uuid, text, date, integer, jsonb) from public;
revoke all on function staff_console.record_terms_acceptance(uuid, timestamptz, uuid, uuid, jsonb, jsonb) from public;
revoke all on function staff_console.correct_terms_acceptance(uuid, timestamptz, uuid, uuid, jsonb, jsonb, text) from public;

grant execute on function staff_console.add_vendor(uuid, timestamptz, uuid, text, jsonb) to hoa_staff;
grant execute on function staff_console.edit_vendor_details(uuid, timestamptz, uuid, jsonb) to hoa_staff;
grant execute on function staff_console.publish_referral_terms(uuid, timestamptz, uuid, text, date, integer, jsonb) to hoa_staff;
grant execute on function staff_console.record_terms_acceptance(uuid, timestamptz, uuid, uuid, jsonb, jsonb) to hoa_staff;
grant execute on function staff_console.correct_terms_acceptance(uuid, timestamptz, uuid, uuid, jsonb, jsonb, text) to hoa_staff;

------------------------------------------------------------------------------
-- The demo seed's functions (D-152). The seed runs as the Workspace role, so it
-- may call these, as it calls staff.create_fictional_member. They make only demo
-- rows, only once: every demo Association shares DEMO-0001, DEMO-0002 and the
-- Demonstration terms, and a later reset finds them made. They tell the Workspace
-- role nothing beyond whether the seed has made them.
------------------------------------------------------------------------------

-- The demo Referral Terms version's id, or null if the seed hasn't made it.
create function staff.demo_referral_terms_id() returns uuid
  language sql stable
  security definer
  set search_path = ''
as $$
  select t.id from mercurius.referral_terms t where t.demo order by t.published_at, t.id limit 1
$$;

-- Whether the seed has made this demo Vendor.
create function staff.demo_vendor_made(p_marketplace_id text) returns boolean
  language sql stable
  security definer
  set search_path = ''
as $$
  select exists (
    select 1 from mercurius.vendor v where v.demo and upper(v.marketplace_id) = upper(btrim(p_marketplace_id))
  )
$$;

-- Makes the demo Referral Terms, as a fictional staff actor, unless they exist.
-- Returns their id.
create function staff.seed_demo_referral_terms(
  p_staff_id uuid,
  p_now timestamptz,
  p_terms_id uuid,
  p_label text,
  p_effective_on date,
  p_rate_basis_points integer,
  p_document jsonb
) returns uuid
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text := staff_console.acting_staff_name(p_staff_id);
  v_existing uuid;
  v_file_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('mercurius-hoa demo referral terms'));
  v_existing := staff.demo_referral_terms_id();
  if v_existing is not null then
    return v_existing;
  end if;
  v_file_id := mercurius.record_file(p_document, p_now);
  insert into mercurius.referral_terms (
    id, demo, label, effective_on, rate_basis_points, document_file_id, published_at, staff_id, staff_name
  )
  values (p_terms_id, true, btrim(p_label), p_effective_on, p_rate_basis_points, v_file_id, p_now, p_staff_id, v_staff_name);
  perform mercurius.log(
    p_now, p_staff_id, v_staff_name, 'referral_terms.publish',
    jsonb_build_object(
      'termsId', p_terms_id, 'label', btrim(p_label), 'effectiveOn', p_effective_on,
      'rateBasisPoints', p_rate_basis_points, 'documentFileId', v_file_id, 'demo', true
    )
  );
  return p_terms_id;
end
$$;

-- Makes a demo Vendor (DEMO-nnnn) with its details and its acceptance of the demo
-- terms, as a fictional staff actor, unless it exists.
create function staff.seed_demo_vendor(
  p_staff_id uuid,
  p_now timestamptz,
  p_vendor_id uuid,
  p_marketplace_id text,
  p_details jsonb,
  p_acceptance_id uuid,
  p_acceptance jsonb,
  p_file jsonb
) returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  v_staff_name text := staff_console.acting_staff_name(p_staff_id);
  v_detail jsonb;
begin
  if btrim(p_marketplace_id) !~* '^DEMO-[0-9]{4}$' then
    raise exception 'The demo seed makes only demo Vendors (DEMO-nnnn)' using errcode = 'check_violation';
  end if;
  perform pg_advisory_xact_lock(hashtext('mercurius-hoa demo vendor ' || upper(btrim(p_marketplace_id))));
  if staff.demo_vendor_made(p_marketplace_id) then
    return;
  end if;

  insert into mercurius.vendor (id, marketplace_id, demo, created_at, created_by_id, created_by_name)
  values (p_vendor_id, btrim(p_marketplace_id), true, p_now, p_staff_id, v_staff_name);
  perform mercurius.insert_vendor_details(p_vendor_id, p_now, p_staff_id, v_staff_name, p_details);
  perform mercurius.log(
    p_now, p_staff_id, v_staff_name, 'vendor.add',
    mercurius.details_detail(p_vendor_id) || jsonb_build_object('demo', true)
  );

  -- The demo foreign key refuses any terms but demo ones.
  v_detail := mercurius.insert_acceptance(
    p_acceptance_id, p_vendor_id, true, p_now, p_staff_id, v_staff_name, p_acceptance,
    mercurius.record_file(p_file, p_now), null, null
  );
  perform mercurius.log(
    p_now, p_staff_id, v_staff_name, 'referral_terms.record_acceptance', v_detail || jsonb_build_object('demo', true)
  );
end
$$;

revoke all on function staff.demo_referral_terms_id() from public;
revoke all on function staff.demo_vendor_made(text) from public;
revoke all on function staff.seed_demo_referral_terms(uuid, timestamptz, uuid, text, date, integer, jsonb) from public;
revoke all on function staff.seed_demo_vendor(uuid, timestamptz, uuid, text, jsonb, uuid, jsonb, jsonb) from public;

grant execute on function staff.demo_referral_terms_id() to hoa_app;
grant execute on function staff.demo_vendor_made(text) to hoa_app;
grant execute on function staff.seed_demo_referral_terms(uuid, timestamptz, uuid, text, date, integer, jsonb) to hoa_app;
grant execute on function staff.seed_demo_vendor(uuid, timestamptz, uuid, text, jsonb, uuid, jsonb, jsonb) to hoa_app;

------------------------------------------------------------------------------
-- Belt and braces: no role but the Staff Console's reads anything here, and
-- none writes directly.
------------------------------------------------------------------------------

revoke all on all tables in schema mercurius from hoa_app, hoa_staff_auth, hoa_people_auth, anon, authenticated, service_role, public;
revoke all on all sequences in schema mercurius from hoa_app, hoa_staff, hoa_staff_auth, hoa_people_auth, anon, authenticated, service_role, public;
revoke all on all functions in schema mercurius from hoa_app, hoa_staff, hoa_staff_auth, hoa_people_auth, anon, authenticated, service_role, public;
-- The Staff Console reads everything here, and writes nothing directly.
grant select on mercurius.stored_file, mercurius.vendor, mercurius.vendor_details, mercurius.current_vendor,
  mercurius.referral_terms, mercurius.referral_terms_acceptance, mercurius.audit_log to hoa_staff;
