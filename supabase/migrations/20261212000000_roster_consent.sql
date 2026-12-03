-- Notice e-mail consent and its revocation (D-061).
--
-- * Consent is recorded by the Manager from the owner's signed form, with its
--   date and source. Its revocation is recorded with the date and how it was
--   received.
-- * A revocation deletes the address and keeps the dates (§ 720.303(4)(a)7,
--   statutory requirement): the one value the Roster clears rather than keeps.
--   The consent's source stays with its date; only the address goes.
-- * A new signed consent after a revocation replaces the revoked one on the
--   owner's row; the audit log keeps "consent given <date>, revoked <date>" for
--   every one.

alter table public.roster_owner
  add column email_consent_revoked_on date,
  add column email_revocation_source text check (btrim(email_revocation_source) <> '');

alter table public.roster_owner drop constraint notice_email_needs_consent;

alter table public.roster_owner add constraint email_consent_state check (
  -- No consent on record.
  (notice_email is null and email_consented_on is null and email_consent_source is null
    and email_consent_revoked_on is null and email_revocation_source is null)
  -- Consent on file: the address with its signed form's date and source.
  or (notice_email is not null and email_consented_on is not null and email_consent_source is not null
    and email_consent_revoked_on is null and email_revocation_source is null)
  -- Revoked: the address gone, the dates kept.
  or (notice_email is null and email_consented_on is not null and email_consent_source is not null
    and email_consent_revoked_on >= email_consented_on and email_revocation_source is not null)
);

grant update (email_consent_revoked_on, email_revocation_source) on public.roster_owner to hoa_app;
