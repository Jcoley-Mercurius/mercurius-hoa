# Launch runbook: mercuriuscommunities.com (#75)

For the founder, who authorises each hosted change, and for the independent reviewer of `scripts/launch-wizard.sh`.

- **Decisions:** D-290 to D-295 are approved; D-296 (protected staging addresses) is proposed. All are in `docs/product/decisions.md`.
- **Facts:** checked read-only on 2026-12-14.
- **Status:** nothing here has been run against a hosted service. HOA-LAUNCH-001A authorises repository work, tests and read-only investigation only.

## Order, in one screen

Production deploys every merge to `main`, and the code deployed now already expects 23 migrations that neither database has. So the release goes in this order. Each step needs the one before it, for the same approved commit.

1. **Protect everything.** Vercel Authentication → All Deployments (stage 2). Nothing can be reached unauthenticated from here on.
2. **Back up.** Dump both databases (stage 3).
3. **Staging environment.** Preview gets its staging addresses, the staging database, Turnstile test keys and no e-mail (stage 4).
4. **Migrate staging, then accept on staging.** Migrate staging (stage 5). Deploy the approved commit to the `release` branch and accept it there, protected (stage 6).
5. **Migrate production** (stage 7). This is offered only after step 4.
6. **Production configuration.** Domains, mail, Turnstile and new credentials (stages 8–12).
7. **Redeploy production** with the approved commit; the deployment ID is recorded (stage 13).
8. **First staff login and presenter** (stage 14). Then the signed-in security acceptance (stage 15).
9. **Retire the legacy keys** (stage 16).
10. **Open.** Only with the founder's acceptance on #75 naming the deployment and commit. Previews are then shown to stay protected (stage 17).

**Founder demonstration (milestone 1)** needs stages 1–16, with All Deployments left on: the founder and presenter sign in to Vercel. **Public commercial demonstration (milestone 2)** adds stage 17.

## What was verified (read-only, 2026-12-14)

| Area | Finding |
|---|---|
| Domains | `mercuriuscommunities.com` and `mercuriushoa.com` are in the "Mercurius' projects" Vercel team, registered through Vercel (Name.com) on 2026-12-14. They expire 2027-12-14, with auto-renew on and transfer lock on. |
| Nameservers and DNS | `ns1/ns2.vercel-dns.com`, verified. Only Vercel's defaults exist (apex and `*` ALIAS, CAA). No MX, SPF, DKIM or DMARC. No project holds either domain. |
| Vercel project | `mercurius-hoa` (`prj_dM7Ui47EBd4jzXwKvkHFDKw3AkAq`) in team `team_zluDhTEetiYkyTDXePcbq3Tj`. Protection is Vercel Authentication, Standard (`all_except_custom_domains`), so a production custom domain would be public. No firewall rules. |
| Supabase | Organisation `ttxymskhfjvjzqguhodc` (Free plan), separate from the Marketplace's. Production is `bdxfvyrivtworcqqrqiq` and staging is `sgotjfitvwjkgffpyyre`. Each has legacy `anon`/`service_role` keys and `default` publishable and secret keys. |
| Migrations | Through the Management API, read-only: both databases have 41 applied, the newest `20270109000000`. Both lack the same 23 (listed below). Neither has a migration the repository lacks. |
| Data | Each database holds one Association, `heronreach-demo`, with `demo = true`. Each has one staff login, the fictional Morgan Reyes, who can't sign in. People logins: 47, all at `example.com` addresses. No real person has a login, so replacing the auth secrets locks no one out. |
| Constraint check | Read-only queries against both databases: no existing row breaks the checks the 23 migrations add (0 violations). |

## Execution sequence

```
bash scripts/launch-wizard.sh --preflight                       # read-only
bash scripts/launch-wizard.sh --dry-run                         # walks every stage, changes nothing
bash scripts/launch-wizard.sh --approved-sha <40-char SHA>      # the real run
bash scripts/launch-wizard.sh --approved-sha <SHA> --stage N    # resume
```

Before a real run, the founder:

- checks out the approved commit, clean;
- runs `npm ci`;
- installs Vercel CLI `69.2.0` globally;
- signs in to `vercel`, `supabase` and `gh` themselves.

The wizard installs nothing and signs in to nothing.

| # | Stage | Phrase(s) | What changes | Evidence the wizard checks | Recovery |
|---|---|---|---|---|---|
| 1 | Preflight | none | Nothing | Tools and exact versions; clean approved checkout; project id, name and team; Supabase organisation and names; the Vercel Authentication value; Preview e-mail (every branch); no `VERCEL_API_TOKEN` or test switch on production; migration inventory; Heron Reach; staff census | n/a |
| 2 | Exposure gate | `protect all deployments` | Vercel Authentication → All Deployments ($0) | Reads `ssoProtection.deploymentType` back and requires `all`. Anything else stops the run. | Same screen |
| 3 | Backups | none (read-only on the databases) | Writes schema and data dumps to a folder outside the repository | Each dump exists and isn't empty; sha256 shown | n/a |
| 4 | Preview and staging | `configure preview`, `replace preview secrets`, `new staging storage key` | Preview variables, including removing every Preview `RESEND_API_KEY` (all branches); the three staging domains on branch `release` | Re-reads the variables (no Preview Resend key left), the domains and their branch, and protection | Re-set or remove each variable; remove the domains |
| 5 | Migrate staging | `migrate staging` | `supabase db push` on staging, after a `--dry-run` plan | Inventory is exact afterwards; a failure or a partial apply stops the run | Fix forward, or restore the stage 3 dump, or rebuild staging from the seed |
| 6 | Staging acceptance | `deploy staging` | The `release` branch, and its Preview deployment | The newest `release` Preview is the approved commit, READY, built after the last variable change. All three staging names refuse unauthenticated requests. Five signed-in checks (below). | Redeploy |
| 7 | Migrate production | `migrate production` | `supabase db push` on production | Exact inventory afterwards | Fix forward, or restore the dump (production holds only seed data) |
| 8 | Domains | `attach domains` | `app.`, `staff.` and `*.` on mercurius-hoa; `HOA_DOMAIN` and `MERCURIUS_EMAIL_DOMAINS` on production | All three are on production with no branch; the apex, `www` and `mercuriushoa.com` are not attached; each name refuses unauthenticated requests | Remove the domains |
| 9 | Google Workspace | `set up workspace mail` | Secondary domain, apex MX, SPF, DKIM and DMARC (`p=none`), Groups, the `jcoley@` alias | Confirmed by the founder | Delete the records |
| 10 | Resend | `set up resend` | A free account of its own; `mail.` records; a sending-only key on production | The key looks like a Resend key; still no Preview Resend key | Revoke the key |
| 11 | Turnstile | `set up turnstile` | A free Cloudflare account and one production widget | Site key format | Recreate the widget |
| 12 | Credentials | `replace production app secrets`, `new production storage key`, `reset production database password` | New `PEOPLE_AUTH_SECRET`, `STAFF_AUTH_SECRET` and `CRON_SECRET`; a named `sb_secret_` key; a new database password and `DATABASE_URL` | Key kind; `DATABASE_URL` names the production project | The old values still work until stage 16 |
| 13 | Production deployment | `redeploy production` | A redeploy of the approved commit | The newest production deployment is the approved commit, READY, built after the last variable change. Its ID is recorded. Four names refuse unauthenticated requests. | Roll back in Vercel |
| 14 | Staff and presenter | `add first staff login` | One staff login in production | Not a shared mailbox; the `DATABASE_URL` is production's; no real staff login exists (a read-only count, and `staff:add` refuses in a locked transaction too); `MERCURIUS_EMAIL_DOMAINS` is passed as approved | Remove the login from the Staff Console |
| 15 | Security acceptance | none | Nothing | Production is still the recorded deployment; protection is still `all`; nine signed-in checks (below) | n/a |
| 16 | Retire legacy keys | `disable staging legacy keys`, `disable production legacy keys` | Disables the legacy JWT-based API keys on each project | Files still upload and download | Re-enable them (reversible) |
| 17 | Open | `open production` | Vercel Authentication → Standard | See [Opening](#opening) | Back to All Deployments |

**Wizard behaviour:**

- **Progress.** A stage runs only when every earlier stage is recorded done for the same approved commit. A stage that touches a deployment is also bound to its ID.
- **Evidence.** Re-running a stage clears its own evidence and that of every later stage. Evidence from another commit is cleared at the start of a run.
- **Declines and failures.**
  - A declined phrase or an unconfirmed check stops the run with exit status 3, "not complete".
  - A failed command, a refused write or removal, or a failed read-back stops it with status 1.
  - It never reports success while anything is unfinished.
- **The state file.** `.env.launch` holds only public values and evidence. It is written atomically and is refused if it is a link or isn't yours.

## Opening

Stage 17 reads the founder's comment on #75 through `gh`. It requires that:

- the author is `Jcoley-Mercurius`;
- the comment is on #75;
- its text records a security acceptance and names both the recorded deployment ID and the approved commit;
- production is still that deployment, and protection is still `all`.

Only then does it ask for `open production`. After the switch it reads the setting back and requires exactly `all_except_custom_domains`, which is Standard: production domains public, previews protected. `none` stops the run, with the instruction to restore protection.

It then requires that:

- the three staging names still refuse unauthenticated requests;
- an unknown name answers 404;
- the demo answers 200 with `X-Robots-Tag: noindex`.

## Migration inventory and review

Missing from both databases, in order. Each file runs in its own transaction under `supabase db push`.

| Version | File | Review |
|---|---|---|
| 20270110000000 | previous_website_notices | New objects; function bodies only |
| 20270111000000 | contracts_and_bids_section | Enum value, alone in its file (Postgres needs it committed before use) |
| 20270111000001 | previous_website_bid_lists | New check constraint; 0 existing violations |
| 20270112000000 | demo_reset | Adds `revoke delete, truncate on all tables in schema public from hoa_app` |
| 20270113000000 | staff_password_reset | New staff tables and functions |
| 20270114000000 | own_domain_unconfigured_event | Enum value, alone |
| 20270114000001 | own_domain_unconfigured | Drops and recreates `staff_console.record_own_domain_check` with a new signature |
| 20270115000000 | own_domain_other_form | Function changes |
| 20270116000000 | staff_resend_invitation | Function changes |
| 20270117000000 | declined_reason | New check; 0 violations |
| 20270118000000 | staff_open_bid_file | Function changes |
| 20270119000000 | staff_invite_remove | New staff invitation and membership tables |
| 20270120000000 | governing_chapter | `staff_console.create_association` goes from 8 to 9 arguments (dropped and recreated); new checks; 0 violations |
| 20270121000000 | condominium_sections | Enum value, alone |
| 20270121000001 | condominium_catalog | Drops and re-adds the `association_document_none` section check; 2 rows, both in allowed sections |
| 20270122000000 | condominium_notice_values | Enum value, alone |
| 20270122000001 | condominium_notices | New check; 0 violations |
| 20270123000000 | video_conference_notices | Replaces `association_document_version_check` with three checks; makes `posted_*` nullable; 0 violations |
| 20270124000000 | bid_summaries | New objects |
| 20270125000000 | condominium_launch_lines | Function changes |
| 20270126000000 | correct_governing_chapter | Function changes |
| 20270127000000 | written_certification_kind | Enum value, alone |
| 20270127000001 | condominium_copy_or_notice | New check; 0 violations (10 `copy_or_notice_done` rows) |

There is no top-level DML: every insert or update sits inside a function body. The deployed `main` code already calls the recreated functions, which is why production's Staff Console can't work until stage 7.

## Recovery strategy

| What | How | Restorable to |
|---|---|---|
| Staging database | The stage 3 dump; or reset and re-seed (staging holds only seed data) | The dump's moment |
| Production database | The stage 3 dump. Before launch it holds only the Heron Reach seed, so re-seeding is equivalent. | The dump's moment |
| Storage files | Not in any database dump. Before launch they are seed files, reproducible from `src/seed/files`. | Re-seed |
| After real data exists | Needs Supabase Pro (daily backups, 7 days) and #76's R2 backups with a timed restore drill | Pro: daily. PITR: to the second. |

**Restore drill, before migrating production:**

1. Load the staging dump into a local stack: `supabase db reset --local`, then `psql` the dump into it.
2. Check the row counts against staging.

This is local only, and touches no hosted database.

**Paid options, for approval only.** None is authorised. Prices are from Supabase's docs as read on 2026-12-14; recheck them before upgrading.

| Option | Cost | Gives |
|---|---|---|
| Supabase Pro, organisation | About $25/month, including $10 of compute credit | Daily backups kept 7 days, no pausing |
| Second project's compute (Micro) | About $10/month, beyond the credit | Staging on Pro too |
| Point-in-time recovery | About $100/month per 7 days kept, per project | Restore to any second |

## Staging acceptance (stage 6)

These checks are signed in to Vercel, on the recorded `release` deployment:

- the sign-in pages on `app.staging.` and `staff.staging.`;
- the demo labelling and noindex;
- a file uploaded, kept and downloaded with the new `sb_secret_` key;
- an invitation kept as a copy with `[e-mail]` in the log;
- a Staff Console sign-in with an authenticator code.

## Security acceptance (stage 15)

These checks are signed in, on the recorded production deployment. The founder records the result on #75, naming the deployment ID and commit, before stage 17.

| Check | Proves |
|---|---|
| Sign-in on `app.` and `staff.`, each asking for an authenticator code | Both login surfaces and MFA work with the new auth secrets |
| A staff login doesn't open the Workspace; a Manager can't open the Staff Console | Role separation (D-126) |
| The Owner Area shows an Owner only their own Association's records | Tenant isolation at the surface; row-level security is tested in CI (`npm run test:db`) |
| An attachment's address opens nothing signed out, or for another Association | Attachment privacy (D-123) |
| `heronreach-demo.` shows "Demonstration: not a real association" and robots noindex | D-072 |
| `no-such-association.`, the apex and `www` serve nothing | The router serves only known names |
| Files upload and download | Storage on the new `sb_secret_` key (#202) |
| `/api/cron/reminder-digest` answered 200 at its daily 13:00 UTC run (Vercel logs) | Cron reaches the app. If it is refused while protected, Vercel's Protection Bypass for Automation is the remedy, separately authorised. |
| Preview logs show `[e-mail]` copies only | Previews send nothing (D-293) |

## Credentials

| Credential | Used by | Stage | Separate operation |
|---|---|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | `src/server/files/object-storage.ts` only | 4 (staging), 12 (production): a named `sb_secret_` key | Yes |
| `DATABASE_URL` | All server code; `staff:add` | 4 (staging, same password, project verified); 12 (production, after a password reset) | The production reset has its own phrase |
| `PEOPLE_AUTH_SECRET`, `STAFF_AUTH_SECRET` | Better Auth; they also encrypt authenticator secrets | 4 (preview), 12 (production) | Only while no real login exists, which is true today |
| `CRON_SECRET` | `/api/cron/*` | 12 | |
| Legacy `anon`/`service_role` keys | Nothing, after #202 | 16: disabled, which is reversible | One phrase per project |
| The `default` secret key | Nothing | Not in the wizard. Delete it once stage 16 holds. | Its own authorisation; irreversible |
| The legacy JWT secret | Nothing; it signs the legacy keys | Not in the wizard: JWT signing-key rotation and revocation | Its own authorisation; irreversible |

**#202 is resolved in the approved commit:**

- A secret key is sent only as `apikey`.
- A publishable key is refused.
- A wrong key now fails loudly, instead of looking like a missing file.

Integration tests run the file store with both a legacy JWT and a secret key, covering:

- signed browser uploads;
- quarantine to records;
- downloads and made-file writes;
- another Association's upload;
- unauthenticated and publishable-key access.

The local gateway, like Supabase's, ignores a `Bearer sb_…` header, so locally the header change can't be told apart. Stage 6 proves it on staging.

**#203 is resolved:** one rule refuses `help@`, `referrals@`, `staff@` and `sales@` at every Mercurius domain as any login. That covers staff, invited colleagues, staff sessions, Managers (demo or not), Owners and e-mail changes.

## Cron

`vercel.json` schedules `/api/cron/reminder-digest` at `0 13 * * *`: once a day, at 13:00 UTC. Vercel calls the production deployment.

## Infrastructure cost register

No new spending is authorised.

| Item | Now | Needed by | Cost |
|---|---|---|---|
| Domains (2) | Bought; auto-renew | n/a | Renews yearly |
| Vercel Pro team | Existing, shared (D-225) | n/a | Existing |
| Vercel Authentication, All Deployments | Off | Stage 2 | $0 |
| Vercel Password Protection | Not used | n/a | $20/month per project. Not authorised. |
| Wildcard domain and certificates | Not attached | Stage 8 | No per-subdomain charge found |
| Supabase | Free, 2 projects | Before real data (D-118, D-124) | See Recovery: about $25/month plus about $10 for the second project |
| Resend, Turnstile, Google Workspace Groups | None | Stages 9–11 | $0 |
| Sentry, uptime check (D-130) | None | Before real customers | Free tiers |
| R2 backups (#76), virus scanning (D-123) | None | Before the first live Association | Free tier for R2; scanning to be costed |

## Commercial website capability (D-295)

| Requirement | Coverage | Where |
|---|---|---|
| A subdomain at onboarding | Yes | `createAssociationWithManager` (D-065) |
| Wildcard DNS and TLS | Ready at stage 8 | D-119, D-291 |
| Unique, held slugs | Yes | `association.subdomain`, `former_subdomain` |
| Reserved names | `app`, `staff`, `www`, `api`, `admin`, `mail`, `static`, `assets`, `staging`. Ecosystem names are not yet reserved. | `RESERVED_SUBDOMAINS`; [#198](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/198) |
| Branding | Text, photo and contact details; no logo | D-071; [#201](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/201) |
| Own domains | Off in production without a token | D-290; [#199](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/199) |

## Blockers

**Protected founder demonstration** (milestone 1):

- the founder approves D-296;
- PR "launch runtime" (#202, #203, D-290, first-only `staff:add`, `staging` reserved) is reviewed and merged, then this PR;
- the founder names the approved commit;
- stages 1–16 run, each phrase authorised in turn (see [Authorisation sequence](#authorisation-sequence));
- the database password reset in stage 12 and the key disabling in stage 16 are separately authorised;
- Heron Reach exists in production (verified). If it is ever missing, re-seeding production is a separately authorised synthetic-demo procedure: `npm run seed` against production, with its own phrase. It is not in the wizard.

**Public commercial demonstration** (milestone 2), on top of the above:

- the founder's security acceptance on #75, naming the deployment and commit;
- stage 17;
- the cron check answered (Protection Bypass for Automation if needed, separately authorised).

**First real customer**, on top of both:

- Supabase Pro, approved with its cost (D-118, D-124);
- #76 backups with a timed restore drill;
- virus scanning (D-123);
- Sentry and an uptime check (D-130);
- migrations applied by a controlled step, not by hand;
- ecosystem names reserved (#198);
- an isolated demonstration environment (#200), so real tenants and the demo don't share a database;
- deletion of the `default` secret key, and JWT signing-key rotation, each separately authorised.

Not blocking: own domains (#199), Turnstile on own domains (#197), the logo (#201), premium domains and design (D-295).

## Authorisation sequence

Each item is a separate founder authorisation, in this order. Nothing may start before the one above it.

1. Approve or amend D-296. Merge the runtime PR, then the wizard PR, after independent review.
2. Name the approved commit (40 characters) on #75.
3. Stage 2: `protect all deployments`.
4. Stages 3–6: backups, Preview configuration, `migrate staging`, `deploy staging`.
5. Stage 7: `migrate production`.
6. Stages 8–11: domains, Workspace, Resend, Turnstile.
7. Stage 12: the app secrets, the storage key, then the database password reset, each separately.
8. Stages 13–15: redeploy, first staff login, acceptance.
9. Stage 16: disable the legacy keys, one project at a time.
10. Founder demonstration (milestone 1).
11. The security acceptance comment on #75; then stage 17, `open production` (milestone 2).
12. Later and separately: Supabase Pro, deleting the `default` secret key, JWT signing-key rotation.

## Remediation matrix (HOA-LAUNCH-001A)

| Finding | Remediation | Where | Test |
|---|---|---|---|
| 1 Protection assumed | Read back from Vercel's API, require `all`, fail closed; re-read before each exposing stage; after opening, require exactly Standard | `require_all_deployments`, stage 17 | "protection is read back", "opening … is never unsafe" |
| 1 Project and environment | Project id, name and team; Supabase organisation and names; `DATABASE_URL` project checked before use | `check_project`, `check_supabase_project`, `url_for_ref` | "preflight fails closed" |
| 1 Checkout and CLIs | Requires the approved 40-character SHA and a clean tree; Vercel CLI exactly 69.2.0; Supabase CLI from `package-lock.json`; no `npx`, no logins, no installs | `check_tools`, `check_checkout` | wrong CLIs; "calls nothing forbidden" |
| 1 Read-only preflight and dry run | No writes of any kind; no state file | | "changes nothing", "writes no state" |
| 6 Resume and dependencies | Every earlier stage required for this commit; resume passes over recorded stages only | `begin`, `stage_done` | "a stage needs every earlier one", "interrupted, then resumed" |
| 6 State file | Atomic write via a temp file and rename; links, non-regular files and other owners refused; mode 600 | `state_guard`, `state_rewrite`; template `write_env` | "through a symlinked state file", "keeps state at mode 600" |
| 6 Evidence | Bound to commit and deployment; cleared on redo or on another commit | `mark_done`, `invalidate_from` | "evidence is invalidated" |
| 6 Success status | Exit 3 when unfinished, 1 on failure; "complete" only when all 17 are recorded; the template's `finish` also says "incomplete" and fails | `unfinished`, `die` | "a declined gate stops the run unfinished" |
| 7 Cron, Turnstile, ShellCheck | Cron is daily at 13:00 UTC; Preview uses Turnstile test keys (verification doesn't check hostnames); ShellCheck is clean on the wizard, harness and template (SC1087 fixed) | This runbook; CI | CI `launch-wizard` job |
| 7 Acceptance binding | Deployment ID and SHA in the founder's #75 comment, read through `gh` | stage 17 | four "opening" refusals |
| 2 Migration inventory | Read-only from the Management API; a version only the database has stops the run; exact after a push | `migration_inventory` | "a partial migration stops" |
| 2 Unapplied review | The table above, with constraint checks against live rows | This runbook | n/a |
| 3 Recovery | Dumps before migrating; Storage seed; paid options costed | stage 3; [Recovery](#recovery-strategy) | "dumps both databases first" |
| 3 Staging first | Staging is migrated and accepted on the approved commit before production is offered | stages 5–7 | "a failed staging migration stops … production is never migrated" |
| 4 #202 | `apikey`-only for secret keys; loud failure on a wrong key | `object-storage.ts` | `tests/integration/object-storage.test.ts`, `tests/unit/object-storage.test.ts` |
| 4 Writes and removals | Every `env add`/`env rm` failure stops the stage; Preview Resend absence re-read | `vercel_env`, `vercel_env_remove` | "failures stop the stage" |
| 4 Separate key operations | New key, password reset, legacy disabling, and deletion or JWT rotation are distinct phrases or out of the wizard | stages 12, 16 | dry-run phrases |
| 5 Preview e-mail | Every branch's Resend key removed and re-checked; `HOA_ALLOW_UNSENT_EMAIL=1` | stage 4 | "removes the branch's preview Resend key" |
| 5 Staff and presenter | First-only enforced in `staff:add` (locked); census before; approved domains passed; database project verified; presenter invited after MFA | stage 14; `addStaffLogin({ onlyFirst })` | staff bootstrap cases; integration test |
| 5 #203 | One rule for every login path | `people/addresses.ts` | `tests/unit/staff-login-rules.test.ts`, Manager invitation test |
| 5 Heron Reach | Verified in preflight; any re-seed is a separate procedure | stage 1 | preflight |
