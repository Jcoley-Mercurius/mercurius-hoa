# Marketplace Vendor details available for a Referral

Research for issue #5 (Wayfinder map #3). **Facts only; this file makes no product decision.** Terms in **bold** are from `GLOSSARY.md`.

**Source:** the local Mercurius Marketplace repository `~/projects/mercurius-marketplace-next`, commit `028d3b3` (2026-11-29), read-only. Paths below are relative to that repository. Facts come from migrations (`supabase/migrations/`), the generated schema (`src/lib/supabase/database.types.ts`), application code and the repository's governance documents. Hosted (production) state is reported only where a governance document records a hosted readback, with its date. No secrets, keys or real vendor or customer data are copied here.

## Answer in brief

- Marketplace holds a **Vendor** as a `contractors` row ("provider" in the UI, `vendor` as a login role). It has business name, description, free-text location, phone, email, website, services (catalog IDs), years of experience and a few marketing fields. The vendor edits all of these itself, so they are **self-reported**. Service area is a separate list of ZIP codes.
- **Verified** facts are held apart from the profile, as nine onboarding checklist items that an admin records. Each item records *that* something was reviewed: a free-text reference to where the proof is kept, a review time, the reviewer, a requirement version and, for licence and insurance, a required expiry date. The licence and insurance documents are files uploaded with the vendor's application. Licence number and insurance policy number are only what the applicant typed. Nothing is stored as structured data for licence type, insurer, coverage types or limits.
- There is **no single "approved" flag.** The authoritative state is `vendor_onboarding.status`: `review`, `active`, `suspended` or `rejected`. An `active` vendor can still be ineligible if a checklist item expires. Matching and public listing use a separate computed eligibility test. `contractors.is_active` mirrors activation and suspension.
- Staff log in through **Supabase Auth** with e-mail and password. Roles live in `user_roles`. Only `admin` gates the back office, and there is no narrower staff role. A recorded owner decision makes the owner the **sole administrator** for the current release (R0).
- Stack: **Next.js 16 / React 19 / TypeScript on Vercel**, with **Supabase** (Postgres 17, Auth, Storage, Edge Functions) hosted in **AWS us-east-2**. Payments use **Stripe**, e-mail uses **Resend** and analytics use **PostHog**.
- "Job" means a `service_requests` row: one homeowner's matched or booked service. Marketplace also has a **`referrals` table** (homeowner refer-a-friend loyalty), which clashes with **Referral**. See the collisions table.

## 1. The Vendor record and its fields

### 1.1 `contractors` (the provider profile)

Columns (from `src/lib/supabase/database.types.ts`, `contractors.Row`):

| Field | Meaning | Who can change it |
| --- | --- | --- |
| `name` | Business name | Vendor (own row) or admin |
| `bio` | Business description | Vendor or admin |
| `location` | Free-text location | Vendor or admin |
| `phone`, `email` | Business contact | Vendor or admin |
| `website`, `logo_url`, `video_url`, `tagline`, `our_promise`, `special_offer` | Marketing content | Vendor or admin |
| `services` | Array of service-catalog IDs (the trades offered) | Vendor or admin |
| `years_experience` | Years in business | Vendor or admin |
| `verified_specialty` | Free text | Admin only (not in the vendor's editable list). No process that verifies it was found. |
| `badges` | Display badges | Admin only, through `admin_set_provider_badges` with a reason. "Top Rated" is hidden because it has no objective criteria (`src/lib/providerBadges.ts`) |
| `rating`, `jobs_completed` | Derived from reviews and completed jobs | No client may write them |
| `is_active` | Platform activation (see §2) | Onboarding decision only, once a provider has onboarding |
| `marketing_enabled` | The operator's separate listing choice | Admin |
| `payouts_paused*` | Payout hold | Finance authority only |
| `user_id` | The bound login account | Account-linking commands only |

Sources:
- Vendor-editable columns: `allowed_cols` in `public.enforce_contractor_update_scope()`, `supabase/migrations/20260930002000_contractor_update_scope_repair.sql`. Admins bypass that check.
- Admin-only and derived fields: `private.guard_contractor_operator_writes()` in `supabase/migrations/20261108001000_phase6_admin_operations.sql`.
- Contact privacy: the public directory projection `r0_public_providers` never returns contact fields, payout state or operator decisions (`supabase/migrations/20260929003000_r0_vendor_readiness.sql`).
- Admin access to contact details: the admin vendor pages select a "safe" column set without e-mail or phone and read contact details through the `get_contractor_contact` RPC (`src/app/admin/vendors/[id]/page.tsx`).

### 1.2 Service area

- `contractor_service_zips` (`contractor_id`, `zip_code`) lists the ZIPs a provider serves.
- `coverage_areas` holds the ZIPs, cities and states Marketplace operates in.
- The approved geography is all of Lee County, Florida, enforced by a backend ZIP allowlist (`AGENTS.md`, "Approved launch configuration"; `mps/PROPOSED-MPS.md` §1). `governance/R0-ONBOARDING-STANDARD-V1.md` item 3 gives the allowlist as 47 ZIPs.

### 1.3 The vendor application (`vendor_applications`)

This is what an applicant submits at `/vendors/apply` (`src/app/vendors/apply/page.tsx`):

- business name, first and last name, e-mail, phone, business address and website
- primary category and services, service areas (free text), team size, years in business and availability
- **"License or business tax receipt number" (required)** and **"Insurance policy number (if insured)"**
- self-declared credentials: Licensed, Fully insured, BBB accredited, Angi listed, Google reviews, Other
- uploaded credential documents (`document_urls`) and free-text notes

All of this is **applicant-entered**. Each change to the intake terms creates a new immutable snapshot, `vendor_application_versions`, and review is tied to one snapshot (`vendor_record_application_version()` in `supabase/migrations/20260905002000_vendor_evidence.sql`).

### 1.4 What is verified: the nine-item activation checklist

`vendor_compliance_evidence.kind` takes one of nine values. They follow the MPS §8 activation checklist (`supabase/migrations/20260905002000_vendor_evidence.sql`; `mps/PROPOSED-MPS.md` §8):

| # | `kind` | MPS §8 item |
| --- | --- | --- |
| 1 | `identity` | Identity and business contact verified |
| 2 | `agreement` | Terms and marketplace agreement accepted, with version and time |
| 3 | `coverage` | Service categories and coverage approved |
| 4 | `license` | Required licensing reviewed |
| 5 | `insurance` | Required insurance reviewed |
| 6 | `bank_authorization` | Payout (ACH) onboarding complete |
| 7 | `profile_pricing` | Profile and pricing claims reviewed |
| 8 | `availability` | Availability and response expectations accepted |
| 9 | `test_notification` | Test notification received |

Each evidence row stores:
- `kind` and `requirement_version`
- `evidence_ref`: free text saying where the proof is kept
- `accepted_at`, the review time, and `expires_at`
- `reviewed_by`, the admin
- `application_version_id` and `supersedes`

The database requires `expires_at` for `license` and `insurance`. Rows are immutable, and replacements supersede the earlier row.

Licence and insurance evidence must reference a document in the reviewed application snapshot (`governance/PHASE-5-ONBOARDING-CHECKLIST.md`, Contract 3). That record also says **"Document sufficiency is unverified"**: the checklist records that an operator reviewed a document, not that it meets a category or jurisdiction rule.

The working operator standard, `governance/R0-ONBOARDING-STANDARD-V1.md`, sets out what to collect for each item. It leaves these as **open owner decisions**:
- **O1:** what counts as identity verification. The interim practice is a call, a business-email reply and a Sunbiz check.
- **O2:** whether a separate vendor or marketplace agreement is needed. None exists; the general Terms of Service plus written R0 participation terms are used.
- **O3:** which licence each category needs.
- **O4:** required insurance types and minimum limits.
- **O5:** the ACH form and where it is stored. Until O5 is decided, "no new applicant can be activated".

A licensing or insurance **exception** may stand in for the document for at most 14 calendar days. It needs a reason, an approver and a follow-up date, and it expires like any other evidence (DEC-2026-047; `supabase/migrations/20261024003000_onboarding_review_fixes.sql`, item 3; `supabase/migrations/20261025001000_onboarding_review_corrections.sql`, item 3).

A second, finer layer exists. `vendor_compliance_requirements` holds service-and-ZIP-specific licence and insurance requirements. Evidence is bound to them, and a "cutover" switch can make them mandatory for matching (`governance/PHASE-5-VENDOR-COMPLIANCE-CUTOVER.md`; `supabase/migrations/20260905017000_vendor_compliance_cutover.sql`). As of a hosted readback dated 2026-11-01, hosted had **0 requirements and cutover was not enforced** (`governance/PHASE-6-VENDOR-COMPLIANCE-EARNINGS-BRIEF.md`, F612-4).

**In short:** Marketplace can show that an admin reviewed a vendor's identity, licence and insurance, when, and until what expiry date. The licence and insurance numbers it holds are the applicant's own entries. It holds no structured insurer, coverage or limit data.

## 2. What "approved" and "active" mean

### 2.1 States

| Record | Values | Status |
| --- | --- | --- |
| `vendor_applications.status` | `pending`, `approved`, `rejected`, `abandoned` | **Legacy.** "since Phase 5 nothing sets it to 'approved'"; only closures write it (`src/lib/applicationQueueState.ts`) |
| `vendor_onboarding.status` | `review` → `active` / `rejected`; `active` ↔ `suspended` | **Authoritative** onboarding state (`supabase/migrations/20260905002000_vendor_evidence.sql`) |
| `contractors.is_active` | boolean | Set true on activation and false on suspension, in the same transaction (DEC-2026-061; `supabase/migrations/20261114001000_onboarding_decision_sets_provider_active.sql`) |
| `contractors.marketing_enabled` | boolean | Operator's separate listing choice; activation does not touch it (same migration) |
| `private.r0_public_listing_exclusions` | row present or absent | Operator "hold" or archive that removes a provider from listing and matching (`supabase/migrations/20260929003000_r0_vendor_readiness.sql`) |

The admin Applications queue shows derived labels: Awaiting review, In review, Active, Suspended, Rejected, Abandoned and "Approved (legacy)" (`src/lib/applicationQueueState.ts`).

### 2.2 Transitions and who makes them

All onboarding decisions go through `public.vendor_decide_onboarding(contractor, expected_revision, action, reason, key)`. It requires the `admin` role (through `vendor_require_operator()`), a reason and an idempotency key, and each decision writes an immutable `vendor_onboarding_events` row (`supabase/migrations/20260905002000_vendor_evidence.sql`; current body in `20261114001000_onboarding_decision_sets_provider_active.sql`). The actions are:

- **activate** (`review` or `suspended` → `active`): allowed only when all nine checklist items are current. It grants the `vendor` role to the reviewed bound account, if there is one, and sets `is_active = true`.
- **suspend** (`active` → `suspended`): sets `is_active = false` and keeps the vendor role.
- **reject** (`review` → `rejected`).
- **renew** (`active` or `suspended`, no status change): records renewed evidence. It does not lift a suspension.

A new application revision sends a rejected or suspended provider back to `review` (`vendor_begin_review`).

The operator UI for this is the "Activation checklist" panel in the admin Applications dialog and on the vendor detail page (`governance/PHASE-5-ONBOARDING-CHECKLIST.md`, "Operator interface").

### 2.3 Eligibility is computed, not stored

- `public.vendor_is_eligible(contractor)` is true when onboarding is `active` **and** all nine evidence items are current: none expired or superseded, and all from the current application version (`20260905002000_vendor_evidence.sql`). An `active` provider whose insurance expires is therefore **ineligible while still `active`**.
- `private.vendor_matching_eligible(contractor)` is the gate for matching and public pricing. Current body: `supabase/migrations/20260930001000_r0_existing_provider_access.sql`. It is false for a held or excluded provider. Otherwise:
  - if cutover is enforced: an "included" cutover decision, plus `vendor_is_eligible`, plus current service/ZIP-scoped evidence;
  - else, if the provider has onboarding: `vendor_is_eligible`;
  - else, a legacy provider: `is_active` is true and the provider is not on the access-managed path.
- `public.r0_provider_listable(contractor)` decides public listing. It requires `is_active`, `marketing_enabled` not false, real content (name, description, one active catalog service) and matching eligibility (`20260929003000_r0_vendor_readiness.sql`).
- The code's own "approved" is the `approved` field of `r0_my_provider_listing()`, which the vendor sees: it equals matching eligibility and no hold (`20260930001000_r0_existing_provider_access.sql`).

### 2.4 Related facts

- "Setup access is not compliance approval, listing, matching, activation or permission to transact" (DEC-2026-024, `governance/DECISION-LOG.md`).
- Eight pre-existing providers entered onboarding review without an application. The owner holds their documents outside the platform (DEC-2026-027, `governance/DECISION-LOG.md`).
- The MPS proposes that provider eligibility reflect suspension, expired requirements, coverage, service capability and payout restrictions automatically. It also says "Public wording must describe only checks Mercurius actually performs" (`mps/PROPOSED-MPS.md` §8). "Licensed", "insured" and "vetted" are used only when current evidence meets an approved definition (`governance/R0-ONBOARDING-STANDARD-V1.md`, general rules).

## 3. Staff accounts, logins and roles

- **Auth provider:** Supabase Auth (`mts/TECHNOLOGY-BLUEPRINT.md` §2). Login is e-mail and password through `supabase.auth.signInWithPassword` (`src/components/providers/AuthProvider.tsx`, `src/app/login/page.tsx`). No OAuth, magic-link or MFA calls were found in `src/`. Configured e-mail templates are provider invitation and password recovery (`supabase/config.toml`). The MTS lists the "MFA decision" as an open owner action (§ integrations table).
- **Roles:** the `public.user_roles` table (`user_id`, `role`), where `app_role` is one of `admin`, `moderator`, `user`, `homeowner`, `vendor`, `business` (`database.types.ts`, Enums). Checks go through `public.has_role(user_id, role)`.
- **How roles are granted:**
  - The signup trigger always grants `homeowner` only and ignores client-supplied role metadata (`supabase/migrations/20260602172542_…sql`: "Vendor/admin roles must be assigned server-side by an admin").
  - `vendor` is granted at activation or at a reviewed existing-provider binding (`governance/PHASE-5-ACTIVATION-ROLE.md`; DEC-2026-024).
  - **No migration or function grants `admin`.** It is assigned outside the application.
- **Route gating:** `src/proxy.ts` validates the session with `auth.getUser()`. It requires `has_role(…,'admin')` for `/admin/*` and `has_role(…,'vendor')` for `/vendor/*`, and fails closed. No route or SQL check found uses `moderator`, `user` or `business`.
- **What admins can do:** every admin operation (vendor onboarding, badges, queues and so on) checks the single `admin` role. There is no read-only or least-privilege staff role. RLS lets admins read every notification row, for example (`governance/TRACEABILITY.md`, TRACE-159 7.5E note). Money actions additionally require a row in `money_authorities` (`user_id`, `granted_by`, `reason`).
- **Who the staff are:** "Josh is the sole administrator and operational contact for R0; there is no independent backup administrator." This is a recorded exception that "does not carry to R1" (DEC-2026-025, `governance/DECISION-LOG.md`). A hosted check on 2026-11-28 found **two admin users**, and whether both are the owner's was not checked. That is open finding AG-1 (`governance/PHASE-7-SOURCING-QUEUE-7-5G-2.md` §6.1).
- **Who the product serves:** the approved MPS defers "property-management companies, HOA organizations, team accounts, delegated access, and portfolio workflows" unless explicitly approved (`mps/PROPOSED-MPS.md` §1, "Proposed initial audience"). `PRODUCT.md` describes the platform as connecting "homeowners, HOAs, and property managers" with providers.

## 4. Stack, hosting and auth

| Area | Fact | Source |
| --- | --- | --- |
| Framework | Next.js `16.4.6` (App Router), React `19.2.8`, TypeScript | `package.json`; `mts/TECHNOLOGY-BLUEPRINT.md` §2 |
| UI | Tailwind CSS 4, Base UI / shadcn-style components, Geist fonts | `package.json`; MTS §2 |
| Runtime | Node `>=24.11 <25`, npm 11 | `package.json` `engines` |
| Hosting | Vercel. `main` deploys to production automatically; other branches do not deploy, "because preview builds share the production database and email keys" | `vercel.json`; `AGENTS.md` (DEC-2026-037) |
| Database, auth, files | Supabase: Postgres 17, Auth, RLS, Storage, Edge Functions (Deno) | `supabase/config.toml`; MTS §2 |
| Database region | Supabase project in **us-east-2** | `governance/R0-RELEASE-CANDIDATE.md` |
| Payments | Stripe Checkout and webhooks, through Supabase Edge Functions | MTS §2; `README.md` environment table |
| Payouts | Owner-operated weekly direct ACH; no Stripe Connect | `AGENTS.md` |
| E-mail | Resend (server-only), with `svix` for webhook verification; Resend sends through Amazon SES (us-east-1) | `package.json`; `README.md`; `governance/R0-RELEASE-CANDIDATE.md` (DNS section) |
| Analytics | PostHog (`posthog-js`, `posthog-node`) and `@vercel/analytics` | `package.json`; `governance/POSTHOG-ANALYTICS.md` |
| Other accounts | GoDaddy (domain), Google Workspace (mail), domain `mercuriusmarketplace.com` | DEC-2026-025 |
| Architecture | Modular monolith; Postgres RPCs hold the transactional rules | MTS §2 |
| Testing | Vitest, Supabase SQL tests, Playwright with axe | `package.json`; MTS §2 |
| Process | Authority order MPS → MDS → MTS → code. Codex is lead architect and reviewer; Claude implements | `AGENTS.md` |

The Marketplace platform fee is 10% of the final service subtotal; bookings made before migration `20261201001000` keep 15% (`AGENTS.md`, DEC-2026-067). `governance/R0-ONBOARDING-STANDARD-V1.md` (2026-10-01) still quotes 15% in its participation terms.

## 5. Terms that collide with `GLOSSARY.md`

| Marketplace term | Marketplace meaning (source) | Mercurius HOA term it collides with |
| --- | --- | --- |
| **job** | A `service_requests` row: one homeowner's request, matched, quoted, scheduled, performed and paid through Marketplace. `job_*` tables reference `service_requests.id` (`database.types.ts`, `job_events` relationships; `request_status` enum) | **Bid Request** (already renamed, D-019) |
| **referral** / `referrals` table | A homeowner refer-a-friend loyalty record: referrer, code, referred e-mail or user, sign-up and first-service points (`supabase/migrations/20260515115355_…sql`; `profiles.referral_code`; `loyalty_source_type` includes `referral`). No `src/` code uses it | **Referral**, **Referral Fee** |
| **contractor** / **provider** / **vendor** | `contractors` table; "provider" in the UI and governance documents; `vendor` login role and portal | **Vendor**, which lists "Contractor" and "provider" as words to avoid |
| **admin** / **operator** | The back-office person, who holds the `admin` role (MPS §4, §9) | **Mercurius Staff** ("operator" retired, D-009) |
| **quote** | A provider's priced proposal on a request (`request_quotes`, `request_quote_proposals`; MPS §5.3) | **Bid**, which lists "Quote" as a word to avoid |
| **match** / **matching** | Automated ranking and offering of one provider at a time with an exclusive offer; "competitive bidding" only if the owner approves (MPS §5.2, §6.2) | **Referral** (avoid "Match"); D-024 excludes automated matching |
| **platform fee** | Marketplace's fee on bookings | **Referral Fee**, which lists it as a word to avoid |
| **homeowner** | The Marketplace customer role | **Parcel Owner**, which lists "Homeowner" as a word to avoid |
| **Sourcing** (admin queue) | Requests with no eligible provider or exhausted offers (DEC-2026-070; MPS §9) | A **Candidate**'s "source" (D-021) |
| **Smart picks**, **featured providers** | Curated or recommended providers (`smart_picks`, `featured_providers` tables; `/admin/smart-picks`, `/admin/featured`) | The neutral **Bid Comparison** (D-022) |
| **review** | Both a customer review of a provider and onboarding review of an applicant | No direct glossary term; ambiguous |

## 6. Open points the source leaves unresolved

These are recorded as open in Marketplace's own documents and are not decided here:
- O1 to O5 in `governance/R0-ONBOARDING-STANDARD-V1.md`: identity standard, vendor agreement, licence per category, insurance limits, ACH form.
- Whether rejection after activation withdraws the vendor role (`governance/PHASE-5-ACTIVATION-ROLE.md`, open items).
- AG-1, the two hosted admin users.
- Whether service/ZIP compliance cutover will be enforced.
