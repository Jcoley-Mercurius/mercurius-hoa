# Launch runbook: mercuriuscommunities.com (#75)

For the founder, who authorises each hosted change, and for reviewers of `scripts/launch-wizard.sh`. Decisions are D-290 to D-295 in `docs/product/decisions.md`. Facts below were checked read-only on 2026-12-14.

Nothing here has been run against a hosted service. Every stage of the wizard that changes one asks for its own typed phrase.

## What was verified

| Area | Finding |
|---|---|
| Domains | `mercuriuscommunities.com` and `mercuriushoa.com` are in the "Mercurius' projects" Vercel team. Registered 2026-12-14 through Vercel (registrar Name.com), expire 2027-12-14, auto-renew on, transfer-locked. The .com registry agrees. |
| Nameservers | `ns1/ns2.vercel-dns.com` at the registry and answering. Vercel marks them verified. Nothing is waiting on propagation. |
| DNS | Only Vercel's defaults: apex and `*` ALIAS, CAA for Let's Encrypt, Google and Sectigo. No MX, SPF, DKIM or DMARC yet. No project holds either domain, so every name answers 404. |
| Vercel project | `mercurius-hoa` (`prj_dM7Ui47EBd4jzXwKvkHFDKw3AkAq`), Git-connected. Every merge to `main` deploys to production; the latest is `1d914bb`. Deployment Protection is Vercel Authentication, Standard (`all_except_custom_domains`): production custom domains would be public. No custom firewall rules. |
| Variables set | `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `PEOPLE_AUTH_SECRET`, `STAFF_AUTH_SECRET` (separate Production and Preview values); `CRON_SECRET` (Production); `VERCEL_PROJECT_ID`, `VERCEL_TEAM_ID`, `MERCURIUS_STAFF_EMAIL` (both). |
| Variables missing | `HOA_DOMAIN` (so every production request fails today), `RESEND_API_KEY`, `EMAIL_FROM`, `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`, `MERCURIUS_HELP_EMAIL`. `VERCEL_API_TOKEN` stays unset by decision (D-290). |
| Supabase | Organisation `ttxymskhfjvjzqguhodc` (Free plan), separate from the Marketplace's. Projects `bdxfvyrivtworcqqrqiq` (production) and `sgotjfitvwjkgffpyyre` (staging), both `us-east-1`. Each has its legacy `anon` and `service_role` keys **and** a `default` publishable and `default` secret key. Which one Vercel holds can't be read back, because it's stored as sensitive. |
| Schema | The #75 notes record both databases migrated through `20270109000000_reminder_digest` on 2026-12-09. `main` has 23 migrations after that, so production code is probably ahead of its schema. Stage 3 checks this before anything is served. |
| Token gap | Without `VERCEL_API_TOKEN`, building the Staff Console's services threw in production, which would have blocked every Staff Console page and every Association onboarding. Fixed in this branch (D-290): production now gets hosting that refuses only own-domain calls. |

## Execution sequence

Run `bash scripts/launch-wizard.sh --preflight` first: it changes nothing. `--dry-run` walks every stage and changes nothing. `--stage N` resumes at stage N.

| # | Stage | Phrase to type | What changes | Recovery |
|---|---|---|---|---|
| 1 | Preflight | none | Nothing. Checks tools, the Vercel login and project, variable names, DNS, Supabase key names (never values) and migration count. | n/a |
| 2 | Exposure gate | `protect production` | Deployment Protection → All Deployments. No cost. | Set it back in the same screen. |
| 3 | Database schema | `migrate staging`, `migrate production` | `supabase db push` to each database, staging first, after listing what's pending. | Migrations only add. A failure stops at the failing file; fix it and push again. Supabase's daily backup is the last resort. |
| 4 | Domain | `attach domains` | Adds `app.`, `staff.` and `*.` to mercurius-hoa (never the apex, `www` or mercuriushoa.com). Sets `HOA_DOMAIN` and `MERCURIUS_EMAIL_DOMAINS` on both targets. | Remove the domains from the project. The gate keeps them private meanwhile. |
| 5 | Google Workspace | `set up workspace mail` | Secondary domain, apex TXT, MX, SPF, DKIM and DMARC (`p=none`), the alias `jcoley@`, and Groups `help@`, `referrals@`, `staff@`, `sales@`. Sets `MERCURIUS_HELP_EMAIL` = `help@` and `MERCURIUS_STAFF_EMAIL` = `referrals@`. | Delete the records or the secondary domain. No licence is involved. |
| 6 | Resend | `set up resend` | A free account of its own. `mail.` records, a production-only sending key restricted to `mail.`, and `EMAIL_FROM` = `Mercurius HOA <no-reply@mail.mercuriuscommunities.com>`. Previews lose any Resend key and get `HOA_ALLOW_UNSENT_EMAIL=1`, so they log mail instead of sending it. | Revoke the key in Resend. Previews already send nothing. |
| 7 | Turnstile | `set up turnstile` | A free Cloudflare account of its own, with Production and Preview widgets for `mercuriuscommunities.com`. | Delete or recreate a widget and set its keys again. |
| 8 | Credentials | one phrase per part (below) | New auth and cron secrets; a new named Supabase secret key per project; optionally a new database password per project. | See [Credential rotation](#credential-rotation). |
| 9 | Acceptance | `redeploy production` | Redeploys the same commit, then walks the security acceptance list below in the browser. | Roll back to the previous deployment in Vercel. |
| 10 | Staff login | `add first staff login` | `npm run staff:add` makes the first staff login in production (D-247). It refuses shared mailboxes (D-292). The presenter is then invited from the Staff Console. | Remove the login from the Staff Console once a second staff member exists. Before that, re-run with the right details. |
| 11 | Open | `open production` | Only after stage 9 passed and the founder recorded it on #75: Deployment Protection back to Standard, so production domains become public. Previews stay protected. | Switch back to All Deployments. |

Ordering rules:

- The gate goes on before any domain is attached (D-294).
- The schema matches the code before anything is served.
- Credentials are replaced before any login exists. `PEOPLE_AUTH_SECRET` and `STAFF_AUTH_SECRET` also encrypt authenticator secrets, so replacing them later would lock out enrolled users.

## Security acceptance

Stage 9 checks each line in the browser, signed in to Vercel. The founder records the result on #75 before stage 11.

| Check | How | Proves |
|---|---|---|
| Unknown names serve nothing | `no-such-association.`, the apex and `www.` show the not-found page | The address router answers only names it knows (`surfaceForHost` → `/no-site` → 404). |
| Protected surfaces ask for sign-in | `app.` and `staff.`, and an Owner Area page, signed out | Workspace, Staff Console and Owner Area are behind their own logins (D-126). |
| Protected pages aren't cached or indexed | `curl -sI` a Workspace page: `Cache-Control: private, no-store`, `X-Robots-Tag: noindex, nofollow` | The proxy's headers for private surfaces. |
| Demo is fictional and hidden | `heronreach-demo.` shows "Demonstration: not a real association", and its source has `robots noindex, nofollow` | D-072. |
| Tenant isolation | CI's `npm run test:db` (50 pgTAP files) on the deployed commit, plus a Manager of the demo seeing only Heron Reach | Association-scoped rows under row-level security (D-120). |
| Outbound mail is controlled | A preview's log shows `[e-mail]` lines and Resend shows nothing from previews. A demo keeps every message except to real Managers ("Not sent: demonstration", D-151). | D-293 and D-151. |
| Storage works with the new key | As the demo's Manager, upload and download a file | The Supabase secret key replaced the legacy one. |
| Cron gets through | Vercel logs: `/api/cron/reminder-digest` answers 200 on a weekday | Vercel's docs don't say whether cron calls pass Deployment Protection, so this is the test. If they don't, add Vercel's Protection Bypass for Automation before stage 11. |
| Schema matches code | Stage 3's `migration list` shows nothing pending on either database | No code runs against an older schema. |
| Setup credentials replaced | Stage 8 parts done, and old keys revoked (rotation step 5) | Nothing that passed through an agent session still works. |

## Credential rotation

**Dependency inventory.** What the app uses, and where:

| Credential | Used by | Production | Preview | Notes |
|---|---|---|---|---|
| `DATABASE_URL` (postgres password, pooler 6543) | All server code; `staff:add`; the seed | prod project | staging project | Login role needs `hoa_app`, `hoa_people_auth`, `hoa_staff`, `hoa_staff_auth`. |
| `SUPABASE_SERVICE_ROLE_KEY` | `src/server/files/object-storage.ts` only: Storage REST, sent as both `apikey` and `Authorization: Bearer` | prod | staging | Legacy JWT or `sb_secret_…`; see the risk below. |
| `SUPABASE_URL` | Storage, and browser uploads | prod | staging | Not secret. |
| Legacy `anon` key, publishable keys | Nothing | | | Can be disabled. |
| Legacy JWT secret | Nothing in the app: logins use Better Auth, not Supabase Auth | | | Still signs the legacy keys, so it must be retired too. |
| `PEOPLE_AUTH_SECRET`, `STAFF_AUTH_SECRET` | Better Auth cookies; encrypts authenticator secrets | own value | own value | Rotate only while no logins exist. |
| `CRON_SECRET` | `/api/cron/*` | set | none (no previews have crons) | |
| `RESEND_API_KEY`, Turnstile keys | Mail; Access Request check | new in stages 6 and 7 | Turnstile only | |
| Supabase CLI login, Vercel CLI login | The person running the wizard | | | Personal; never stored by the wizard. |

**Supabase's current position.** Its knowledge-base article says "it is no longer possible to rotate the legacy anon, service and JWT secrets", and that legacy keys are deprecated in early 2027. So rotation means moving to the new keys:

1. **New named secret key** (stage 8, `new staging storage key`, then `new production storage key`). Settings → API Keys → New secret key, named `hoa_storage_<environment>`, set as `SUPABASE_SERVICE_ROLE_KEY`. Staging first.
2. **Verify** (stage 9): upload and download a file on that environment.
   - **Risk:** the app sends the key as `Authorization: Bearer` too, and Supabase's docs say new keys belong in the `apikey` header only. If Storage rejects the upload, put the previous key back (it's still valid) and ship the header change tracked in [#202](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/202) first.
3. **Database password** (optional, `reset <environment> database password`). Dashboard → Database settings → Reset. Supabase updates its own pooler. `DATABASE_URL` in Vercel must be replaced, then redeployed. Production fails to connect between the reset and the redeploy, which is acceptable before launch.
4. **Redeploy** (stage 9).
5. **Revoke the old credentials.** This is a separate authorisation, done by hand after stage 9 passes. Settings → API Keys:
   - delete the `default` secret key;
   - deactivate the legacy `anon` and `service_role` keys (reversible);
   - then JWT Keys → move off the legacy JWT secret and revoke it. Until that's revoked, a leaked legacy secret could still sign a `service_role` token.
   - Repeat for staging.

**Recovery.** Every step before 5 keeps the previous credential working, so going back means setting the old value in Vercel and redeploying. Deactivated legacy keys can be reactivated. A deleted secret key or a revoked JWT secret can't be restored: make a new key and set it.

Not authorised yet: resetting a database password, revoking or deactivating any key, or creating new Supabase keys.

## Infrastructure cost register

No new spending is authorised. Figures are from the providers' docs as read on 2026-12-14. Recheck them before anything is upgraded.

| Item | Now | Needed by | Cost |
|---|---|---|---|
| Domains (2) | Bought; auto-renew | n/a | As charged at purchase; renews yearly |
| Vercel Pro team | Existing, shared (D-225) | n/a | Existing subscription; usage beyond the plan is metered |
| Vercel Authentication, All Deployments | Off | Stage 2 | $0 on every plan |
| Vercel Password Protection | Not used | n/a | $20/month per project on Pro. Not authorised. |
| Vercel WAF custom rules and IP blocking | Not used | n/a | $0 on every plan |
| Wildcard domain and certificates | Not attached | Stage 4 | No per-subdomain charge found in Vercel's docs |
| Supabase | Free, 2 projects | Pro before the first live Association (D-118, D-124) | Pro is a paid plan with compute per project. Price to be confirmed before upgrading. |
| Resend | None | Stage 6 | Free tier; paid only if volume outgrows it |
| Cloudflare Turnstile | None | Stage 7 | Free: 10 hostnames per widget (#197) |
| Google Workspace | Existing | Stage 5 | Secondary domain, aliases and Groups add no licence |
| Sentry | None | Before real customers (D-130) | Free plan |
| Uptime check | None | Before real customers (D-130) | Free tier of a provider to be chosen |
| R2 backups (#76) | None | Before the first live Association (D-124) | Free tier, then storage-based |
| Virus scanning (D-123) | None | Before the first live Association | To be costed |

**Per Association:** $0 in domains and certificates. It adds marginal Vercel usage, database and file storage, and Resend volume.

## Commercial website capability (D-295)

| Requirement | Coverage | Where |
|---|---|---|
| Subdomain at onboarding | Yes: the Staff Console's new-Association form requires one | `createAssociationWithManager` (D-065) |
| Wildcard DNS and TLS | Ready once stage 4 runs; Vercel issues the wildcard certificate on its nameservers | D-119, D-291 |
| Unique slugs | Yes: database `unique`, and a former subdomain stays held and redirects | `association.subdomain`, `former_subdomain` |
| Reserved names | Partly: `app`, `staff`, `www`, `api`, `admin`, `mail`, `static`, `assets`. Ecosystem names (marketplace, communities, university and others) aren't reserved. | `RESERVED_SUBDOMAINS`; [#198](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/198) |
| Branding and contact | Display name, description, homepage photo, Management Firm name, address, phone and e-mail. No logo or colours. | D-071; logo in [#201](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/201); richer design is premium (D-295) |
| Public versus protected | Public Site versus Owner Area behind sign-in, with private cache and noindex headers, and download-forcing files | D-066, D-123, D-126 |
| Tenant isolation | One database, Association-scoped rows under row-level security, plus one data module | D-120; `supabase/tests` |
| Activation, suspension, offboarding | Launch and take offline (Manager, recorded director); departure (Staff Console), after which nothing is served | D-071, D-073 |
| Own domains | Built, but off in production until a narrower credential exists | D-290; [#199](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/199) |
| Incremental cost | See the register above | |

There's no "Mercurius Commercial System" document in this repository. D-295 records the requirement here; reconciling it with that system happens outside the repository.

## Blockers

**Before the first demonstration** (Heron Reach, presenter):

- stages 2–4 and 6–10;
- the security acceptance passed;
- stage 11 is needed only if prospects must open the demo without a Vercel login.

**Before the first real Association**, on top of the above:

- Supabase Pro (D-118, D-124);
- backups and a timed restore drill (#76);
- virus scanning (D-123);
- Sentry and an uptime check (D-130);
- an automatic way to apply migrations on deploy (#75);
- protected preview routing (#75);
- ecosystem names reserved (#198);
- shared mailboxes refused as logins in the app ([#203](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/203));
- revocation of the old credentials (rotation step 5);
- an isolated demonstration environment, if adopted ([#200](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/200)).

Not blocking: own domains (D-290, #199), Turnstile on own domains (#197), logo branding (#201).
