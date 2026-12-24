# Launch runbook: mercuriuscommunities.com (#75)

For the founder, who authorises each hosted change, and for the independent reviewer of `scripts/launch-wizard.sh`.

- **Decisions:** D-290 to D-297 are approved, D-296 (protected staging addresses) and D-297 (recovery by reconstruction while the databases hold fixtures only) on 2026-12-14. All are in `docs/product/decisions.md`. The wizard reads that file in the approved commit: stage 3 stops unless D-297 is in its Approved section, and stage 4 unless D-296 is.
- **Facts:** checked read-only on 2026-12-14.
- **Status, 2026-12-15:** the founder ran stages 1–3 for `641c3c3`, then stage 4 partly: Vercel refused the first staging address (`git_branch_not_found`), because `release` didn't exist yet. Stage 4 had already set Preview's variables, its two auth secrets, a staging Storage key and the staging `DATABASE_URL`. No staging address is attached and All Deployments is still on. The wizard now attaches the addresses in stage 6, after `release` is pushed and has a READY build. See [Resuming after the partial stage 4](#resuming-after-the-partial-stage-4-2026-12-15).
- **Status, 2026-12-15, later:** the founder ran stages 1–5 for `52e5a5b`, kept the four Preview secrets in stage 4, and pushed `release` at `52e5a5b` in stage 6. Vercel started no Preview build of `release`: it had already built that commit from `main`. No staging address is attached. See [Stage 6 when Vercel doesn't build release](#stage-6-when-vercel-doesnt-build-release-2026-12-15).
- **Status, 2026-12-21:** stages 1–16 are complete for `2b55d13`, recorded on #75. That is milestone 1. Stage 17 is deferred and its receipt is left to expire. This runbook is now the record of that launch: don't rerun the wizard. Later changes follow [protected development](protected-development.md) (D-304, D-305), and recovery follows [recovery](recovery.md) (D-306).

## Order, in one screen

Production deploys every merge to `main`, and the code deployed now already expects 23 migrations that neither database has. So the release goes in this order. Each step needs the one before it, for the same approved commit.

1. **Protect everything.** Vercel Authentication → All Deployments (stage 2). Nothing can be reached unauthenticated from here on, and every later stage reads this back from Vercel before it starts.
2. **Back up.** Roles, schema and data of both databases, with checksums, while both hold fixtures only (stage 3, D-297).
3. **Preview's settings.** Preview gets the staging database, its own auth secrets and Storage key, Turnstile test keys and no e-mail (stage 4). No address yet: Vercel attaches a branch's address only once the branch exists.
4. **Migrate staging, then accept on staging.** Migrate staging and confirm its exact inventory (stage 5). Then push the approved commit to `release`, wait for its READY Preview build, attach the three staging addresses to Preview for `release` only, and accept that deployment, protected, with staging's own staff login and demo Manager (stage 6).
5. **Migrate production** (stage 7). This is offered only while staging still serves the deployment accepted in stage 6.
6. **Production configuration.** Domains, mail, Turnstile and new credentials (stages 8–12).
7. **Redeploy production** with the approved commit. The deployment that `app.`, `staff.` and `*.` actually serve is resolved from Vercel and recorded, with a fingerprint of the variables it was built with (stage 13).
8. **First staff login and presenter** (stage 14). Then the signed-in security acceptance (stage 15), which prints the receipt line the founder posts.
9. **Retire the legacy keys** (stage 16), only while the accepted deployments still serve.
10. **Open.** Only with the founder's receipt on #75. Every check is repeated after the switch, and any failure switches straight back (stage 17).

**Founder demonstration (milestone 1)** needs stages 1–16, with All Deployments left on: the founder and presenter sign in to Vercel. **Public commercial demonstration (milestone 2)** adds stage 17.

## What was verified (read-only, 2026-12-14)

| Area | Finding |
|---|---|
| Domains | `mercuriuscommunities.com` and `mercuriushoa.com` are in the "Mercurius' projects" Vercel team, registered through Vercel (Name.com) on 2026-12-14. They expire 2027-12-14, with auto-renew on and transfer lock on. |
| Nameservers and DNS | `ns1/ns2.vercel-dns.com`, verified. Only Vercel's defaults exist (apex and `*` ALIAS, CAA). No MX, SPF, DKIM or DMARC. No project holds either domain. |
| Vercel project | `mercurius-hoa` (`prj_dM7Ui47EBd4jzXwKvkHFDKw3AkAq`) in team `team_zluDhTEetiYkyTDXePcbq3Tj`. Protection is Vercel Authentication, Standard (`all_except_custom_domains`), so a production custom domain would be public. No firewall rules. |
| Supabase | Organisation `ttxymskhfjvjzqguhodc` (Free plan), separate from the Marketplace's. Production is `bdxfvyrivtworcqqrqiq` and staging is `sgotjfitvwjkgffpyyre`. Each has legacy `anon`/`service_role` keys and `default` publishable and secret keys. |
| Migrations | Through the Management API, read-only: both databases have 41 applied, the newest `20270109000000`. Both lack the same 23 (listed below). Neither has a migration the repository lacks. |
| Data | Each database holds one Association, `heronreach-demo`, with `demo = true`. Each has one staff login, the fictional Morgan Reyes, who can't sign in. People logins: 47, all at `example.com` addresses. No real person has a login, so replacing the auth secrets locks no one out, and both meet D-297's "fixtures only". |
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

### Where the wizard keeps things

| What | Where | Protection |
|---|---|---|
| State: public values and evidence only | `~/.mercurius-hoa-launch/state` (`LAUNCH_HOME` overrides the folder) | The folder must be yours, mode 700, not a link, outside the repository, in a parent no one else can write to. The file must be yours, mode 600, not a link. Writes go to a temporary file in the same folder, then a rename. |
| The run lock | `~/.mercurius-hoa-launch/lock/` with the run's pid | Taken with `mkdir`, so only one real run at a time. Released on exit. A lock left by a crash is named with its pid; remove it by hand only when no run is going. |
| Supabase links | A private copy of this commit's `supabase/` per database command, under the same folder | Linked, checked to name the intended project, used once, deleted. The repository's own `supabase/.temp` is never read, written or deleted. |
| The Supabase access token | Read from the CLI's sign-in, handed to `curl` as a header through a pipe | Never in a file, on a command line or in the log |
| Database passwords and other secrets | Read hidden; passed on standard input or in the one command's environment | Never stored. A database password is asked once per stage and dropped when the stage ends. |
| Dumps | A folder you name: absolute, yours, mode 700, outside the repository, empty | `SHA256SUMS` beside them, checked again before each migration |

| # | Stage | Phrase(s) | What changes | Evidence the wizard checks | Recovery |
|---|---|---|---|---|---|
| 1 | Preflight | none | Nothing | Tools and exact versions; clean approved checkout; project id, name, team and Git link (`Jcoley-Mercurius/mercurius-hoa`, production branch `main`); no protection bypass, shareable link or OPTIONS allowlist; Supabase organisation and names; the Vercel Authentication value; every variable entry (an unreadable or paged list is a failure, never "none"); no `VERCEL_API_TOKEN` or test switch on production; no guarded variable shared between production and preview; migration inventory; each database's fixtures-only counts; Heron Reach; D-296 and D-297 | n/a |
| 2 | Exposure gate | `protect all deployments` | Vercel Authentication → All Deployments ($0) | Reads `ssoProtection.deploymentType` back and requires `all`; no bypass; Exceptions confirmed empty by hand | Same screen |
| 3 | Backups | none (read-only on the databases) | Roles, schema and data dumps of both databases, to your folder | D-297 approved; both databases fixtures only, immediately before; six non-empty dumps; full sha256 of each in `SHA256SUMS`; you confirm an encrypted copy off this machine verifies | n/a |
| 4 | Preview settings | `configure preview`; `replace preview secrets` and `new staging storage key` only for a secret this launch hasn't already set | Preview variables, removing every Preview `RESEND_API_KEY` and every branch override of a guarded variable. No domain. | D-296 approved; each write and removal read back (one preview-wide entry, of the intended kind); no guarded variable shared with production; a secret this launch set and no one has changed since is kept, not set again ([Resuming](#resuming-after-the-partial-stage-4-2026-12-15)); protection | Re-set or remove each variable |
| 5 | Migrate staging | `migrate staging` | `supabase db push` on staging, after a `--dry-run` plan | Dumps unchanged; staging still fixtures only; inventory exact afterwards; a failure or a partial apply stops the run | [Recovery](#recovery-strategy) |
| 6 | Staging: branch, addresses, acceptance | `push release`, `attach staging domains`, `add staging staff login` (each asked only if not already done) | `release` on GitHub, set to the approved commit (`git push`, never forced, only when `origin` pushes to exactly one address, this repository on GitHub), and its Preview build; the three staging addresses on Preview for `release` only; one staff login in staging | Staging's inventory still exact; `release` read back from GitHub at the approved commit; a READY Preview deployment of it, from Vercel's list, before any address; each address attached for `release`, none for production; all three serve one READY deployment of the approved commit from `release`, built after the last Preview variable change (if Vercel didn't point them at the build, the wizard opens it to redeploy; if Vercel started no build of `release`, it asks for Create Deployment from `release`); they and its generated URL refuse unauthenticated requests; Heron Reach in staging; five signed-in checks; the deployment and its variable fingerprint are recorded | Redeploy; remove the addresses; leave `release` (only Preview builds it) |
| 7 | Migrate production | `migrate production` | `supabase db push` on production | Staging still serves the stage 6 deployment with the same variables, on the exact schema; production fixtures only; dumps unchanged; not between 12:30 and 14:30 UTC, while the daily digest may run; exact inventory afterwards | [Recovery](#recovery-strategy) |
| 8 | Domains | `attach domains` | `app.`, `staff.` and `*.` on mercurius-hoa; `HOA_DOMAIN` and `MERCURIUS_EMAIL_DOMAINS` on production | All three on production with no branch; the apex, `www` and `mercuriushoa.com` not attached; each name answers only Vercel's sign-in | Remove the domains |
| 9 | Google Workspace | `set up workspace mail` | Secondary domain, apex MX, SPF, DKIM and DMARC (`p=none`), Groups, the `jcoley@` alias | Confirmed by the founder | Delete the records |
| 10 | Resend | `set up resend` | A free account of its own; `mail.` records; a sending-only key on production | The key looks like a Resend key; still nothing unsafe on Preview | Revoke the key |
| 11 | Turnstile | `set up turnstile` | A free Cloudflare account and one production widget | Site key format | Recreate the widget |
| 12 | Credentials | `replace production app secrets`, `new production storage key`, `reset production database password` | New `PEOPLE_AUTH_SECRET`, `STAFF_AUTH_SECRET` and `CRON_SECRET`; a named `sb_secret_` key; a new database password and `DATABASE_URL` | Key kind; `DATABASE_URL` parsed, with production's own host and user | Only the old Supabase key still works, until stage 16. The old database password stops at once, so the serving deployment loses its database until stage 13; the old app secrets are gone after stage 13 ([#212](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/212)) |
| 13 | Production deployment | `redeploy production` | A redeploy of the approved commit | `app.`, `staff.` and `*.` serve one READY production deployment of the approved commit from `main`, built after the last production variable change; it and its generated URL answer only Vercel's sign-in; the deployment and variable fingerprint are recorded | Roll back in Vercel |
| 14 | Staff and presenter | `add production staff login` | One staff login in production | Production still serves the recorded deployment and variables; not a shared mailbox; a Mercurius address; the `DATABASE_URL` is production's; no usable staff login exists (the runtime's own test, run read-only), unless this run already made yours; `staff:add` refuses in a locked transaction too | Remove the login from the Staff Console |
| 15 | Security acceptance | none | Nothing | Still the recorded deployment and variables, before and after; nine signed-in checks (below); prints the receipt line | n/a |
| 16 | Retire legacy keys | `disable staging legacy keys`, `disable production legacy keys` | Disables the legacy JWT-based API keys on each project | Both accepted deployments still serve, with the variables they were accepted with (so the new storage keys are the ones in use); files still upload and download | Re-enable them (reversible) |
| 17 | Open | `open production` | Vercel Authentication → Standard | See [Opening](#opening) | Automatic: back to All Deployments |

**Wizard behaviour:**

- **Progress.** A stage runs only when every earlier stage is recorded done for the same approved commit. Stages 13–17 are also bound to the recorded production deployment.
- **Protection, every time.** Every stage from 3 to 16 reads Vercel Authentication back and requires `all` before it does anything, including on resume.
- **Evidence.** Re-running a stage clears its own evidence and that of every later stage: the stage marks and the recorded deployments, variable fingerprints, acceptance time and backup folder. Evidence from another commit is cleared at the start of a run. Facts about hosted services are kept, as they stay true: the staff logins each database made, the Preview secrets this launch set (`LAUNCH_PREVIEW_<NAME>`, Vercel's entry id and change time, never a value) and when this launch first backed up (`LAUNCH_FIRST_BACKUP_AT`).
- **Declines and failures.**
  - A declined phrase or an unconfirmed check stops the run with exit status 3, "not complete".
  - A failed command, a refused write or removal, or a failed read-back stops it with status 1.
  - It never reports success while anything is unfinished.

### Resuming after the partial stage 4 (2026-12-15)

**What happened.** Stage 4 asked for the three staging addresses on Preview for branch `release`. Vercel refused the first with `git_branch_not_found`: `release` is first pushed in stage 6. By then stage 4 had set every Preview variable, replaced `PEOPLE_AUTH_SECRET` and `STAFF_AUTH_SECRET`, stored a new `hoa_storage_staging` key as `SUPABASE_SERVICE_ROLE_KEY` and stored the staging `DATABASE_URL`. Stage 4 wasn't recorded done. No address is attached, and All Deployments is still on.

**What changed.** Stage 4 now sets variables only. Stage 6 does, in order: confirm staging's inventory is exact; check that `origin` pushes to exactly one address, this repository on GitHub; push the approved commit to `release` under `push release` and read it back from GitHub; wait for its READY Preview build; attach the three addresses under `attach staging domains`; then require that all three, and the build's generated URL, serve that one approved deployment and refuse signed-out visitors, before any staging login or acceptance. Production's migration (stage 7) still needs stage 6 recorded.

**Secrets are set once per launch.** When stage 4 sets `PEOPLE_AUTH_SECRET`, `STAFF_AUTH_SECRET`, `SUPABASE_SERVICE_ROLE_KEY` or `DATABASE_URL` for Preview, it records Vercel's entry id and change time (`LAUNCH_PREVIEW_<NAME>`). A repeated or resumed stage 4, under this commit or a later one, keeps each one Vercel still holds unchanged: no new auth secrets, no second Storage key, no second paste of the database address. One changed since is set again, under its phrase. The run of 2026-12-15 kept no such record, so for each of those four the wizard says when it was set, after this launch's first backups, and asks whether to keep it. Answer `y` to keep it. Answer `n` only to replace it: for the Storage key, delete the existing `hoa_storage_staging` in Supabase first, as the wizard then asks you to confirm none is listed.

**A new approved commit invalidates evidence, not hosted state.**

| | On a new approved commit |
|---|---|
| Stage marks 1–17 | Cleared at the start of the run: every stage runs again for the new commit, in order |
| Backup folder (stage 3) | Cleared when stage 3 runs again; the folder itself stays on disk |
| Staging deployment and variable fingerprint (6), production's (13), acceptance time (15) | Cleared when those stages run again |
| `LAUNCH_PREVIEW_*`, `LAUNCH_FIRST_BACKUP_AT`, the staff logins made (`LAUNCH_STAGING_STAFF`, `LAUNCH_FIRST_STAFF`) | Kept |
| Hosted state: protection, Preview variables, `release`, attached addresses, applied migrations | Untouched; each stage reads it back. Stage 2 reads All Deployments back; stage 6 offers to move `release` forward to the new commit (never forced) and finds the addresses already attached |

**Stage 3 runs again, into a new empty folder.** Every later stage checks the dumps stage 3 recorded for the approved commit, and they must be taken immediately before that commit's migrations. Dumping is read-only and takes minutes. Keep the first folder: it is the state before anything was migrated. Once stage 6 has made staging's staff login, staging is no longer fixtures only, so a new commit after stage 6 stops at stage 3 by design (D-297) until a lossless restore is rehearsed and separately authorised.

**To resume:**

1. If a terminal is still waiting in stage 4, press Ctrl-C there. The wizard releases its lock; stage 4 stays unrecorded and nothing else changes. (On 2026-12-15 that run had already exited: no lock, stages 1–3 recorded for `641c3c3`.)
2. After this fix is reviewed and merged, the founder names the merge commit (40 characters) on #75 as the new approved commit.
3. Check it out, clean, and run `npm ci`.
4. Make a new, empty backup folder, mode 700, outside the repository. Keep the first one.
5. `bash scripts/launch-wizard.sh --preflight`, then `bash scripts/launch-wizard.sh --approved-sha <new SHA>`. With no `--stage`, it starts at stage 1 and clears the old commit's marks.
6. Stage 2: `protect all deployments`; it reads All Deployments back. Stage 3: the new folder and both database passwords. Stage 4: `configure preview`, then `y` to keep each of the four secrets it lists.
7. Stages 5 and 6 follow at once: stage 5 shows a read-only plan (it asks for staging's database password), then asks for `migrate staging`; stage 6 asks for `push release`, then `attach staging domains`. Pressing Enter at any phrase stops there, unfinished; resume later with `--stage N`, as the wizard prints.

### Stage 6 when Vercel doesn't build release (2026-12-15)

**What happened.** Stage 6 pushed `release` at `52e5a5b`, which `main` had already built for production. Vercel listed no deployment of `release` at all, hours later: not building, not failed, none. The wizard waited ten times for a READY build, then stopped. Nothing was attached.

**What changed.** Stage 6 now reads the state of `release`'s Preview builds, not only whether one is READY:

- READY: it goes on to the addresses, as before.
- Still building or queued: it says so and waits.
- Failed or cancelled, with none on its way: it stops and points at the build log.
- None at all: it says Vercel hasn't started one, opens the Deployments page again, and asks for one from the branch: Create Deployment, Git reference `release`. Never a new commit on `release`: that wouldn't be the approved one, and stage 6 would refuse it.

`push release` already authorises `release`'s Preview build, so asking Vercel for it needs no new phrase.

**To resume** (`release` is at the approved commit, with no build): in Vercel, Deployments → Create Deployment → Git reference `release` → Create Deployment, and wait for Ready. Then `bash scripts/launch-wizard.sh --approved-sha <approved SHA> --stage 6`. It finds `release` already at the approved commit and doesn't push again, finds the READY build, then asks for `attach staging domains`. If you run it before creating the deployment, it asks for the same thing, then reads the build back.

## Hosted interfaces the wizard relies on

The wizard calls each service only in the forms below. The test harness's stubs accept only these forms and fail any other call. "Confirm" lists what a separately authorised, read-only readback of the live project should check before stage 2, because neither the CLI's help nor the docs pin it down.

| Call | Form | Source | Confirm in the readback |
|---|---|---|---|
| Any Vercel read | `vercel --scope team_… api PATH -X GET -q teamId=team_… --raw` | Vercel CLI 69.2.0's packaged help: `api` documents `-X, --method` (default GET), `-q, --query <KEY=VALUE>` ("URL-encoded, repeatable. Does not change the method") and `--raw` | That `api` with `-X GET` runs non-interactively and exits non-zero on a 4xx |
| Project | `/v9/projects/prj_…` | Vercel REST API | `link.type`, `link.org`, `link.repo`, `link.productionBranch`; `ssoProtection.deploymentType`; that `protectionBypass` and `optionsAllowlist` are the fields for automation bypass, shareable links and the OPTIONS allowlist, and are empty |
| Variables | `/v10/projects/prj_…/env` | Vercel REST API | Each entry has `id`, `key`, `target`, `gitBranch`, `type`, `updatedAt`; no `pagination.next` at this project's size |
| Domains | `/v9/projects/prj_…/domains` | Vercel REST API | `name` and `gitBranch` per domain |
| What an address serves | `/v4/aliases/HOST`, then `/v13/deployments/dpl_…` | Vercel REST API | Alias: `projectId`, `deploymentId` (on today's production alias). Deployment: `target`, `readyState`, `meta.githubCommitSha`, `meta.githubCommitRef`, `createdAt`, `url`. Whether `*.` resolves as `%2A.` |
| Set a variable | `vercel env add NAME --environment T --sensitive\|--no-sensitive --force --yes --project prj_…`, value on standard input | CLI 69.2.0 help for `env add` | Nothing more: each write is read back by entry |
| Remove a variable | `vercel env remove NAME --environment T [--git-branch B] --confirm-name NAME --project prj_…` | CLI 69.2.0 help for `env remove`: `--yes` is deprecated there ("Agents can't approve with --yes") | That a removal by `--environment preview` doesn't touch an entry that also targets production. The wizard stops before stage 4 if one exists, so this never arises in the run. |
| Roll back protection | `vercel project protection enable mercurius-hoa --vercel-authentication --deployment-type all --yes` | CLI 69.2.0 help for `project protection` | Nothing: read back after use |
| An unauthenticated visitor | `curl -s -o /dev/null -D - URL`, no redirects followed | Vercel's Vercel Authentication docs describe a redirect to Vercel's login, with no status code | What a protected address answers today: a 401 from `server: Vercel`, or a redirect to `https://vercel.com/sso-api` or `https://vercel.com/login`. The wizard accepts only these, and refuses a 403 and anything marked `x-vercel-mitigated` (the firewall) |
| The founder's receipt | `gh api repos/Jcoley-Mercurius/mercurius-hoa/issues/comments/ID`; `gh api --paginate --slurp repos/…/issues/75/comments` | GitHub REST API; gh 2.x | `user.id` 284688086 and `author_association` `OWNER` for the founder's comments on #75 |
| Supabase reads | `GET /v1/projects/REF`; `GET …/database/migrations`; `POST …/database/query/read-only` with fixed, aggregate-only SQL | Supabase Management API | Nothing new: used read-only on 2026-12-14 |
| The `release` branch | `gh api repos/Jcoley-Mercurius/mercurius-hoa/git/matching-refs/heads/release`, then the exact ref `refs/heads/release` | GitHub REST API ("matching references": an array, empty when none match; a prefix match, so the exact name is picked out) | Nothing: an answer that isn't an array is a failure, never "no branch" |
| Pushing it | `git remote get-url --push --all origin` first: exactly one address, and it must be this repository on GitHub (`https://`, `git@` or `ssh://` form; an address carrying a credential is refused, and none is printed). Then `git push origin <approved SHA>:refs/heads/release`, never forced | git: `get-url --push --all` lists the push URLs (`pushurl`, else `url`) with `insteadOf` and `pushInsteadOf` applied, which is where `git push` goes, so a right fetch URL can't hide a push elsewhere | Nothing: read back from GitHub |
| Its Preview build | `/v7/deployments` with `projectId`, `branch=release`, `sha=<approved SHA>`; each result's `uid`, then `/v13/deployments/dpl_…` | Vercel REST API, "List deployments" (filters `projectId`, `branch`, `sha`; `target` is null for a preview) | That `branch` and `sha` filter as documented. The wizard checks each deployment it picks with `/v13` anyway. That Vercel builds a new branch whose commit another branch has built: it didn't on 2026-12-15, and its docs don't say. |
| Asking for that build | Dashboard: Deployments → Create Deployment → Git reference `release` | Not found in Vercel's docs; the dashboard's wording is from memory | Its wording. The wizard reads the result back with the row above, so a build from anywhere else, or of another commit, isn't taken |
| A branch's address | Dashboard: Add Domain → host → Preview → Git branch `release`, read back from `/v9/projects/prj_…/domains` | Vercel refused it with `git_branch_not_found` while `release` didn't exist (2026-12-15) | Whether Vercel points a new branch address at that branch's existing deployment. The docs don't say; the wizard reads each address and, if not, opens the deployment to redeploy. |

### Readback, 2026-12-14 (read-only, founder-authorised)

Read through Vercel's API (the Vercel connector), `curl` without credentials, and `gh`. Nothing was changed, and no variable value was decrypted.

| Item | Found | For the wizard |
|---|---|---|
| Project | `mercurius-hoa`, `prj_dM7Ui47EBd4jzXwKvkHFDKw3AkAq`, account `team_zluDhTEetiYkyTDXePcbq3Tj` | As expected |
| Protection | `ssoProtection: { enabled: true, deploymentType: "all_except_custom_domains" }`; Password Protection and Trusted IPs off | The value the wizard calls Standard. Stage 2 changes it to `all`. |
| `link.*`, `protectionBypass`, `optionsAllowlist` | Not in the connector's project view, and the Vercel CLI isn't installed on this machine | **Still to confirm**, with `vercel api /v9/projects/prj_… -X GET -q teamId=… --raw` on the founder's machine. Until then: preflight's `check_project` stops if `link.*` is missing or differs, but `bypass_problems` reads an absent `protectionBypass` or `optionsAllowlist` as none, so their absence must be confirmed, not assumed. |
| Variables | 14 entries, each with `id`, `key`, `target`, `type`, `updatedAt`; no Git-branch entries; no `RESEND_API_KEY`, `VERCEL_API_TOKEN` or test switch | **`MERCURIUS_STAFF_EMAIL` is one entry for production and preview.** Preflight warns; stage 4 stops until it is split in the dashboard (untick Preview), then sets Preview's own. `VERCEL_PROJECT_ID` and `VERCEL_TEAM_ID` are shared too, which is harmless: they aren't guarded and hold no secret. |
| Domains | Only `mercurius-hoa.vercel.app`, with `pagination` | As expected |
| Alias | `/aliases/mercurius-hoa.vercel.app` gives `projectId` and `deploymentId` (`dpl_4Nigqzxy5Kam9AJNBaHe6TAweASi`) | The fields `alias_target` reads |
| Deployment | `readyState` READY, `target` production, `meta.githubCommitSha` `1d914bb…` (#196's merge), `meta.githubCommitRef` main, `createdAt`, `url` | The fields `deployment_facts` reads. The connector shows `project.id`; the REST API documents `projectId`, which the wizard reads: confirm with the same `vercel api` call. |
| Signed-out answer, generated URLs | `302`, `location: https://vercel.com/sso-api?url=…`, `server: Vercel`, `x-robots-tag: noindex` | Matches what `require_protected` accepts |
| Signed-out answer, `mercurius-hoa.vercel.app` | **`500` from the app, `server: Vercel`.** Under Standard, the production `.vercel.app` address is public. The runtime log shows why it fails: `HOA_DOMAIN must be set in production`, in middleware, on every request (21 in 24 hours, 4 visitors). | Fails closed: nothing is served. Stage 2 (All Deployments) puts it behind sign-in. After stage 17 it is public again, under a name outside `HOA_DOMAIN`, so it serves nothing. |
| Cron | `/api/cron/reminder-digest` ran at 13:56 UTC and failed: `RESEND_API_KEY must be set in production` | Quiet window widened to 12:30–14:30 UTC |
| #75 comments | 7, all by `Jcoley-Mercurius`, id 284688086, `OWNER`; `--paginate --slurp` returns an array of pages; each comment has `id`, `user`, `author_association`, `issue_url`, `created_at`, `updated_at`, `body` | The fields `check_receipt` reads |

**On the protection values.** Vercel's Deployment Protection docs list `all_except_custom_domains` as Standard Protection and `prod_deployment_urls_and_all_previews` as "(Legacy) Standard Protection". Stage 17 requires the first after the switch, and treats the second, `none`, or anything else as a failed check and rolls back. The readback should confirm which value the dashboard's Standard writes today.

## Opening

**The receipt.** Stage 15 records the acceptance time and prints one line:

```
LAUNCH-ACCEPT v1 project=prj_dM7Ui47EBd4jzXwKvkHFDKw3AkAq sha=<approved SHA> deployment=<dpl_…> aliases=app.mercuriuscommunities.com,staff.mercuriuscommunities.com,*.mercuriuscommunities.com acceptance=<UTC time> decision=approve
```

If the founder accepts, they post it as a new comment on #75. Stage 17 reads it through `gh` and requires that:

- the author is the founder (`Jcoley-Mercurius`, id 284688086, `OWNER`), and the comment is on #75;
- it was posted after the acceptance it names, and never edited;
- it holds exactly one line starting `LAUNCH-`, identical to the printed line: an approval, for this project, commit, deployment, the three addresses and this acceptance;
- the acceptance is less than 72 hours old;
- no later comment by the founder on #75 holds a line starting `LAUNCH-REVOKE` or another `LAUNCH-ACCEPT`.

To withdraw, the founder posts `LAUNCH-REVOKE v1 deployment=<dpl_…>`. A rejection needs nothing: without the receipt, stage 17 doesn't open.

**Before the switch**, stage 17 also requires that production still serves the accepted deployment with the accepted variables, that no bypass, shareable link or OPTIONS allowlist is set, that protection is still `all`, and that the founder confirms Deployment Protection Exceptions list no domain (no API field for them is confirmed yet).

**After the switch** it requires, in order:

- protection is exactly `all_except_custom_domains`;
- `app.`, `staff.` and `*.` still serve the accepted deployment, with the accepted variables;
- no bypass, shareable link or OPTIONS allowlist;
- the apex, `www.`, `mercuriushoa.com` and `www.mercuriushoa.com` are not attached;
- the three staging addresses, the staging deployment's generated URL and the production deployment's generated URL still answer only Vercel's sign-in;
- `app.` and `staff.` answer 200; the demo answers 200 with `X-Robots-Tag: noindex`; an unknown name answers 404.

**Rollback.** If any of these fails, the wizard at once runs `vercel project protection enable mercurius-hoa --vercel-authentication --deployment-type all --yes` and reads `all` back. If the CLI can't, it opens the Deployment Protection page and waits, reading the setting back each time Enter is pressed, up to ten times. If it still isn't `all`, it stops with "PRODUCTION MAY BE PUBLIC". The operator is the founder running the wizard. By hand: Settings → Deployment Protection → Vercel Authentication → All Deployments → Save.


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


**Who runs against the new schema while the old code is deployed.** From stage 7 until stage 13's redeploy, production's deployed `main` code meets the migrated schema. Only two callers can reach it in that window: team members signed in to Vercel (production is behind All Deployments from stage 2), and the daily `/api/cron/reminder-digest` at 13:00 UTC. Stages 7 and 13 refuse to start between 12:30 and 14:30 UTC: Vercel runs the digest at some point in the 13:00 hour (13:56 on 2026-12-14). Staging is the same: from stage 5, only signed-in team members reach Preview deployments, including older ones still running the previous code.

## Recovery strategy

> **Ended.** This section describes recovery while both databases held fixtures only. Both have since had real logins. The restore steps below also leave out role memberships, migration history and Storage files ([#209](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/209)). Use [recovery](recovery.md).

**While both databases hold fixtures only (D-297).** Before launch neither database holds anything real. Recovery is reconstruction, not a tested restore:

| What | How |
|---|---|
| Staging or production database | Load the stage 3 dumps (roles, then schema, then data) into a clean, empty target: a new Supabase project, or for a rehearsal a throwaway local Postgres of the same major version. Never reset a database and restore over it, and never restore into the database that failed. |
| Storage files | Not in any dump. Before launch they are seed files, reproducible from `src/seed/files`. |
| Checking a dump | `shasum -a 256 -c SHA256SUMS` in the backup folder. The wizard checks the same sums before each migration. |

"Fixtures only" is not assumed. The wizard checks it read-only, immediately before stages 3, 5 and 7, through aggregate counts: no non-demo Association, no People login outside `example.com`, no staff login that can sign in. Any other answer stops the run. A lossless restore must then be rehearsed into a clean target, and separately authorised, before anything is migrated.

Stage 6 makes staging's first real staff login, so staging stops being fixtures only. Redoing stage 5 after stage 6 therefore stops by design.

**Restore rehearsal (local only, optional before stage 7).**

1. Start an empty Postgres of the project's major version in a throwaway container, with no volume.
2. `psql` the roles dump, then the schema dump, then the data dump into it.
3. Compare row counts for `public.association`, `people."user"` and `staff."user"` with the read-only counts the wizard printed.
4. Remove the container.

This touches no hosted database and needs no `supabase db reset`.

**After real data exists:** Supabase Pro (daily backups, 7 days) and #76's R2 backups with a timed restore drill. Point-in-time recovery restores to the second.

**Paid options, for approval only.** None is authorised. Prices are from Supabase's docs as read on 2026-12-14; recheck them before upgrading.

| Option | Cost | Gives |
|---|---|---|
| Supabase Pro, organisation | About $25/month, including $10 of compute credit | Daily backups kept 7 days, no pausing |
| Second project's compute (Micro) | About $10/month, beyond the credit | Staging on Pro too |
| Point-in-time recovery | About $100/month per 7 days kept, per project | Restore to any second |

## Staging acceptance (stage 6)

**Order.** Staging's addresses can only be attached once `release` exists and has a READY Preview build, so stage 6 pushes `release` first, waits for the build, attaches the addresses, and only then makes anyone a login.

**Identities on staging.** Staging starts with no one who can sign in. Under the phrase `add staging staff login`, the wizard runs `npm run staff:add` against staging, with the same first-login-only rule as production (D-247), at the founder's own Mercurius address. The founder then signs in to `staff.staging.`, sets up an authenticator, and invites a demo Manager to Heron Reach at their own Mercurius address. Previews send no e-mail (D-293), so the invitation link is read from the protected deployment's runtime log, under `[e-mail]`. Neither identity exists in production.

These checks are signed in to Vercel, on the recorded `release` deployment:

- the sign-in pages on `app.staging.` and `staff.staging.`, each asking for an authenticator code;
- the demo labelling and noindex;
- a file uploaded, kept and downloaded with the new `sb_secret_` key;
- a missing file shown as missing, with no Storage refusal in the logs;
- an invitation kept as a copy, with `[e-mail]` in the log.

## Security acceptance (stage 15)

These checks are signed in, on the recorded production deployment. If they pass and the founder accepts, the founder posts the receipt line stage 15 prints (see [Opening](#opening)).

| Check | Proves |
|---|---|
| Sign-in on `app.` and `staff.`, each asking for an authenticator code | Both login surfaces and MFA work with the new auth secrets |
| A staff login doesn't open the Workspace; a Manager can't open the Staff Console | Role separation (D-126) |
| The Owner Area shows an Owner only their own Association's records | Tenant isolation at the surface; row-level security is tested in CI (`npm run test:db`) |
| An attachment's address opens nothing signed out, or for another Association | Attachment privacy (D-123) |
| `heronreach-demo.` shows "Demonstration: not a real association" and robots noindex | D-072 |
| `no-such-association.`, the apex and `www` serve nothing | The router serves only known names |
| Files upload and download | Storage on the new `sb_secret_` key (#202) |
| `/api/cron/reminder-digest` answered 200 at its daily 13:00 UTC run (Vercel logs) | Cron reaches the app. Vercel's docs don't say whether cron calls pass Deployment Protection; if it is refused while protected, Protection Bypass for Automation is the remedy, separately authorised, and stage 17 would then refuse to open until it is removed again. |
| Preview logs show `[e-mail]` copies only | Previews send nothing (D-293) |

The Owner Area check signs in as Pat Alvarez (`pat.alvarez@example.com`), the one **Parcel Owner** login in every demo (D-150). The seed gives Pat a password nobody knows unless `SEED_PAT_ALVAREZ_PASSWORD` is set, and production's and staging's were seeded without it (#75). `npm run -s demo:pat-password -- --project-ref <ref> --preflight` checks, read-only, that the login is Pat's alone, has one password and two-factor sign-in off, reaches only demos and opens at least one demo's Owner Area now. Without `--preflight`, and only with its own approval, it sets the password and ends Pat's sessions after the same checks pass in the write's transaction, and otherwise writes nothing. It asks for the `DATABASE_URL` and the password in hidden prompts only, accepts only that project's address at Supabase's own server, and sends nothing until the server's certificate is verified. If the connection is lost, or the script is stopped, while saving, it says the outcome is unknown: try the new password before running it again.

## Credentials

| Credential | Used by | Stage | Separate operation |
|---|---|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | `src/server/files/object-storage.ts` only | 4 (staging, `hoa_storage_staging`, once per launch), 12 (production): a named `sb_secret_` key | Yes |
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

**#203 is resolved:** one rule refuses `help@`, `referrals@`, `staff@` and `sales@` at every Mercurius domain, and its subdomains, as any login. That covers staff, invited colleagues and their resent invitations, staff sessions, Managers (demo or not), Owners and e-mail changes. A People login made at such an address before the rule can't sign in, hold a session or receive a password reset.

## Cron

`vercel.json` schedules `/api/cron/reminder-digest` at `0 13 * * *`: once a day, at 13:00 UTC. Vercel calls the production deployment, at some point in that hour, and doesn't follow redirects. On 2026-12-14 it ran at 13:56 and reached the app under Standard Protection (it then failed: `RESEND_API_KEY must be set in production`). Whether it passes All Deployments is still unknown: the stage 15 check answers that. Stages 7 and 13 keep clear of 12:30–14:30 UTC.

## Infrastructure cost register

No new spending is authorised.

| Item | Now | Needed by | Cost |
|---|---|---|---|
| Domains (2) | Bought; auto-renew | n/a | Renews yearly |
| Vercel team, on **Pro** since 2026-12-23 UTC, shared (D-225) | Existing. On Hobby until then (D-226, [#215](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/215)) | In place | Not recorded here |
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

- a separately authorised read-only readback confirms the [hosted interfaces](#hosted-interfaces-the-wizard-relies-on);
- PR "launch runtime" (#202, #203, D-290, first-only `staff:add`, `staging` reserved) is reviewed and merged, then this PR;
- the founder names the approved commit;
- stages 1–16 run, each phrase authorised in turn (see [Authorisation sequence](#authorisation-sequence));
- the database password reset in stage 12 and the key disabling in stage 16 are separately authorised;
- Heron Reach exists in production (verified). If it is ever missing, re-seeding production is a separately authorised synthetic-demo procedure: `npm run seed` against production, with its own phrase. It is not in the wizard.

**Public commercial demonstration** (milestone 2), on top of the above:

- the founder's receipt on #75, posted from stage 15's line;
- stage 17;
- the cron check answered (Protection Bypass for Automation if needed, separately authorised, and removed again before opening).

**First real customer**, on top of both:

- Supabase Pro, approved with its cost (D-118, D-124);
- encrypted, verified database connections, required by the app and by both databases (#232);
- #76 backups with a timed restore drill;
- virus scanning (D-123);
- Sentry and an uptime check (D-130);
- migrations applied by a controlled step, not by hand;
- ecosystem names reserved (#198, D-310);
- an isolated demonstration environment (#200, D-313), so real tenants and the demo don't share a database;
- deletion of the `default` secret key, and JWT signing-key rotation, each separately authorised.

Not blocking: own domains (#199), Turnstile on own domains (#197), the logo (#201), premium domains and design (D-295).

## Authorisation sequence

Each item is a separate founder authorisation, in this order. Nothing may start before the one above it.

1. Approve D-296 and D-297 (done, 2026-12-14). Authorise the read-only readback of the hosted interfaces (done, 2026-12-14; results in [Hosted interfaces](#hosted-interfaces-the-wizard-relies-on)).
2. Merge the runtime PR, then the wizard PR, after independent review.
3. Name the approved commit (40 characters) on #75.
4. Stage 2: `protect all deployments`.
5. Stages 3–6: backups; `configure preview` (and `replace preview secrets`, `new staging storage key` for a secret not yet set); `migrate staging`; `push release`, `attach staging domains`, `add staging staff login`.
6. Stage 7: `migrate production`.
7. Stages 8–11: domains, Workspace, Resend, Turnstile.
8. Stage 12: the app secrets, the storage key, then the database password reset, each separately.
9. Stages 13–15: redeploy, first staff login, acceptance.
10. Stage 16: disable the legacy keys, one project at a time.
11. Founder demonstration (milestone 1).
12. The receipt comment on #75; then stage 17, `open production` (milestone 2).
13. Later and separately: Supabase Pro, deleting the `default` secret key, JWT signing-key rotation.

## Remediation matrix (HOA-LAUNCH-001A re-review)

Each row answers a finding of the independent re-review. Tests are in `scripts/launch-wizard.test.sh` unless named.

| Finding | Remediation | Where | Test |
|---|---|---|---|
| Tested deployment ≠ serving deployment | Each address is resolved to the deployment it serves (`/v4/aliases`), then that deployment is read (`/v13/deployments`): one deployment for all addresses, READY, this project, the approved commit, the right branch, built after the newest variable change. A fingerprint of every variable entry reaching it (ids and change times, never values) is recorded with it, and both are re-checked before stages 7, 14, 15, 16 and 17 and after opening. | `require_serving`, `require_still_serving`, `config_of` | "the serving deployment is resolved from each address, every time" (split addresses at stages 7 and 15; a redeploy at 16; another commit; still building; a variable changed after the build; a variable replaced out of band) |
| `LAUNCH_ENV_CHANGED_AT` isn't a live snapshot | Removed. Variables are read live from Vercel each time. | `config_of` | as above |
| Any 401/403 counted as Vercel Authentication | Only a 401 from `server: Vercel`, or a redirect to `vercel.com/sso-api` or `vercel.com/login`. A 403, another server, or a firewall answer fails. Generated deployment URLs are probed too. Bypass, shareable links and the OPTIONS allowlist must be empty; Exceptions are confirmed by hand. | `probe`, `require_protected`, `bypass_problems` | "probes accept only Vercel's own sign-in"; "refuses a protection bypass" |
| Free-text acceptance | A structured, exact receipt line, from the founder by login and id, on #75, posted after the acceptance, unedited, within 72 hours, not withdrawn | `receipt_line`, `check_receipt` | nine refused receipts and a stale one |
| Standard readback | Exactly `all_except_custom_domains`, per Vercel's docs (the legacy value fails); a failed check after opening rolls back to `all`, read back, with a dashboard fallback | `post_open_checks`, `restore_all_deployments` | "a failed check after opening closes it again" (none, legacy, apex attached, staging public, generated URL public, CLI refused) |
| CLI contract | Only documented forms of Vercel CLI 69.2.0: `api -X GET -q`, `env add --environment … --project`, `env remove --confirm-name`. Each write and removal is read back by entry. An unreadable or paged variable list fails. Stubs reject any other form. | `vercel_get`, `vercel_env`, `vercel_env_remove`, `env_json` | "uses only documented command forms"; "an unreadable variable list…"; "a variable Vercel didn't keep…" |
| D-296 not checked | Stage 4 (and 6) require D-296 in the Approved section of the commit's decision log; stage 3 requires D-297 | `require_decision` | "decisions must be approved in the commit" |
| Untrusted working directory, no lock | State in a private home outside the repository, ownership and modes checked, parent not writable by others, an exclusive lock | `prepare_home`, `take_lock`, `state_guard` | "refuses to start" (inside the repository, folder or file readable by others, writable parent, lock held, symlink) |
| Bearer token on disk | Through a pipe to `curl` only | `sb_api` | "passes the Supabase token through a pipe only"; "writes no secret to disk" |
| Shared Supabase link metadata | A private, verified link per command; the repository's `supabase/.temp` untouched | `with_database` | "leaves the repository's Supabase link alone"; "a link to the wrong project stops" |
| Branch overrides | Every Preview branch override of a guarded variable is removed in stage 4, and none may remain; no guarded entry may be shared by production and preview | `config_problems`, stage 4 | "finds a preview branch's own database"; "removes the branch's own preview database"; "refuses one entry shared…" |
| Database URL substring match | Parsed as a URL: the project's own pooler user or direct host, database `postgres`, a password; never repeated back | `url_for` | "a look-alike database address is refused" |
| Resume trusted a local mark | Every stage from 3 reads protection from Vercel first | `begin` | "won't resume once protection was loosened" |
| Stage 7 trusted a SHA-only marker | Stage 7 re-resolves staging and compares deployment and variables with stage 6's record | stage 7 | "staging addresses split…" |
| Recovery | Roles, schema and data dumps with full checksums, re-verified before each migration; fixtures-only checked live; D-297 for reconstruction; a clean target, never reset-then-restore | stage 3, `verify_backups`, `require_fixture_only` | "data that isn't fixtures stops the backups"; "a changed dump stops production's migration" |
| Stage 16 didn't recheck | Both accepted deployments, with their variables, before any key is disabled | stage 16 | "a redeployed production stops key retirement" |
| Stage 14 not resumable | Carries on when the only usable login is the one this run recorded | `bootstrap_staff` | "resumes after its own login was made"; "but not someone else's" |
| Stage order (founder's run, 2026-12-15): stage 4 attached `release`'s addresses before stage 6 pushed `release` | Stage 4 sets variables only. Stage 6: exact inventory, `push release` read back from GitHub, a READY build, then `attach staging domains`, then all three and the generated URL on one approved, protected deployment. Preview secrets are set once per launch and kept on resume | stages 4 and 6, `release_sha`, `release_build`, `staging_domains`, `kept_preview` | "staging, in the order Vercel allows"; "a partial stage 4, resumed"; "the 2026-12-15 partial stage 4, carried to a new approved commit" |
| No build of `release` (founder's run, 2026-12-15): Vercel didn't build `release` at a commit `main` had built, and stage 6 only waited | Stage 6 tells a missing build from one building or failed. For none, it asks once for Create Deployment from `release`, never a new commit; a failed one stops at once | stage 6, `release_build` | "staging, in the order Vercel allows": `failed6`, `nobuild6`, `nobuildresume`, `nocreate` |
| Bootstrap predicate mismatch | The wizard runs the runtime's own usable-staff SQL, kept identical by a unit test | `USABLE_STAFF_LOGIN` | `tests/unit/launch-wizard-sql.test.ts` |
| Staging identities undocumented | Authorised by its own phrase; documented above | stage 6 | full run |
| Redo kept auxiliary evidence | Redo clears deployments, fingerprints, acceptance time and backup folder of the stages it invalidates | `evidence_of`, `invalidate_from` | "redoing a stage clears what rests on it" |
| Template stores a secret | `write_env` is documented as local development only; the example accepts only a Stripe test key | `.agents/skills/wizard/template.sh` | ShellCheck in CI |
| Lenient stubs | Strict stubs for every tool; unknown forms fail every case | harness | every case |
| Cron during migration | Stages 7 and 13 refuse between 12:30 and 14:30 UTC, as the digest ran at 13:56 | `require_quiet_hour` | "production isn't migrated beside the 13:00 UTC digest" |
