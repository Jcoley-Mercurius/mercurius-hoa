# Recovery (HOA-LAUNCH-003C)

**Status: approved, 2026-12-23 (D-306). Verified on local stacks only: no hosted project has been backed up in full or restored.** Lossless hosted recovery is a separate prerequisite for any release that changes the schema, and hasn't been shown. The hosted steps it describes still need their own approval each time. For the founder, and for whoever has to restore Mercurius HOA.

## Two rules, one for each kind of trouble

The founder has decided both. They looked as if they conflicted; they cover different cases.

| Case | Rule until the first real customer | Source |
|---|---|---|
| Production is lost, with no schema change under way | It may be **rebuilt**: new project, migrations, demo seed, logins made again. Changes made in the demos and anything visitors sent are lost | Founder, 2026-12-21, on [#209](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/209): extends D-297 |
| A release changes the database schema | It needs evidence of **lossless** recovery first. Rebuilding isn't enough | D-302, 2026-12-22 |

D-297 stays in the Approved section, amended by D-306, because the launch wizard checks for it. A backup, when there is one, is always tried before a rebuild.

## Before the first release that changes the schema

| # | Needed | State |
|---|---|---|
| 1 | This procedure approved | Done, D-306 |
| 2 | The rehearsal passes on the current migrations | Passed 2026-12-24 UTC on all 64, on local stacks with fictional data. It doesn't stand in for steps 3 to 6 |
| 3 | A script that takes all nine parts below from a hosted project, read-only, with checksums. It hides what is typed before its prompt appears | Not built: [#237](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/237) |
| 4 | A real **staging** backup made with it, restored into an empty local target and compared | Not done. Reads hosted data: its own approval |
| 5 | Lossless **hosted** recovery: a backup restored into a new, temporary hosted project and compared the same way | Not done. Its own approval |
| 6 | On the day: a fresh backup of the project being migrated, restored and compared, as listed below | Each time |

Steps 3 to 6 aren't needed to finish HOA-LAUNCH-003, because no schema release is planned. All of them are needed before one.

## Until paid backups exist

Both Supabase projects were on the Free plan, which has no daily backups, when last read. So:

- no real Association goes into either database;
- before any hosted migration, all four of these, on the same day:
  1. a fresh backup of that project, made as below, with its checksums;
  2. that backup restored into an empty local target, and compared;
  3. the migration applied to staging and accepted there;
  4. the founder's approval naming the project and the migration;
- production Heron Reach and the other demos are never reset to recover. A restore or a rebuild goes into a **new, empty** project, never over the one that failed.

Before the first real Association: Supabase Pro (daily backups, kept 7 days) and [#76](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/76)'s off-site copies with a timed restore (D-118, D-124). Neither spending is authorised yet.

## What a backup must hold

The launch's stage 3 dumps held three of these nine. [#209](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/209) found four of the rest, and the review of this procedure found the Storage triggers and the default access.

| Part | How it is taken | If it is missing |
|---|---|---|
| Schema | `supabase db dump` | Nothing works |
| Data | `supabase db dump --data-only --use-copy`, without Storage's two vector tables | Nothing works |
| Roles | `supabase db dump --role-only`, kept for reference | Not needed to restore: see step 1 |
| **Role memberships** | In no dump. Granted again in step 1 | The app can't run one query |
| **Migration history** | A separate dump of the `supabase_migrations` schema | The next migration run would try all 64 again |
| **Storage files** | Copied out through the Storage API, bucket by bucket | Rows point at files that don't exist |
| **Default access** | In no dump. A new Supabase project gives its public API roles (`anon`, `authenticated`, `service_role`) everything created in `public`. The first migration takes that away. Repeated in step 1 | The restore hands those roles access to every table in `public`. The Data API is off (D-120), but the database's own refusal is gone |
| **Storage triggers** | The two triggers on `storage.objects` that refuse to delete or replace a kept file (D-123). In no dump: Supabase leaves its `storage` schema out. Their definitions are read from the database | The app works, but nothing at the database stops a kept file being deleted |
| **Settings kept outside the database** | Nothing to dump. See the list below | Sign-in, mail or files fail |

A backup folder holds people's data and must be treated that way: outside the repository, readable by one person, encrypted if it leaves the machine.

**Outside the database:** the project's API keys, the database password, both auth secrets, and the Vercel variables that carry them. A restore into a new project has a new address, new keys and a new password, so production's `DATABASE_URL`, `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` all change and need a release. **The two auth secrets must stay the same**: they encrypt authenticator secrets, so with new ones everyone has to enrol again.

## Restoring

Into a new, empty project of the same Postgres major version. `scripts/rehearse-restore.sh` runs these same steps.

1. **The app's roles.** Create `hoa_app`, `hoa_people_auth`, `hoa_staff` and `hoa_staff_auth`, each `nologin`, and grant each to `postgres`. Don't run the whole roles dump: it also sets the platform's own roles, which a target may refuse and a new project already has. Then run the three `alter default privileges … revoke` statements from the first migration, **before** any table exists.
2. **Schema, then data**, in one transaction, with `session_replication_role = replica` before the data so no trigger fires.
3. **Migration history.** Load its two dumps. Then `supabase db push --dry-run` must say the database is up to date. If history was lost, `supabase migration repair --status applied` for each version the schema already holds.
4. **Storage files.** Upload each file to the bucket and name its restored row gives.
5. **Storage triggers.** Put them back after the files, because they refuse a file being replaced. Then check that deleting a file in `records` is refused.
6. **Reconcile.** Every table's rows match, by count and by contents; everything that decides access or behaviour matches (the script's `shape` lists it); the public API roles can reach none of the app's tables; every file, those in quarantine too, is byte for byte what was backed up; every kept file's SHA-256 matches the one the app recorded; no row without a file; no file in `records` without a row.
7. **Point the app at it**, as a release with its own approval, then the read-back in [protected development](protected-development.md#read-back-after-each-release).

**Uploads still in quarantine** aren't records yet: they were never checked or kept. Proposed: copy them, but don't treat a lost one as a failed restore. The Manager uploads it again (product choice).

## What the rehearsal showed

`bash scripts/rehearse-restore.sh`, 2026-12-24 UTC, on all 64 migrations. Two throwaway local Supabase stacks, no hosted call, nothing done to the development database. It takes no address or credential, so it can't reach a hosted project.

| Check | Result |
|---|---|
| Backup of the Heron Reach demo | 51 files, 1.6 MB; under a minute |
| Restore into an empty project | Under a minute |
| Rows | 105 tables, equal by count and by contents. For Storage's file list, only what identifies each file is compared, because putting files back changes its timestamps |
| Policies, row-level security, views and their options, functions and their settings, triggers (Storage's too), columns, constraints, indexes, types, sequences, extensions, roles, memberships, grants and default grants | 4,351 facts, all equal |
| Supabase's public API roles | Can reach none of the app's tables |
| Migration history | 64 recorded; a push would run none |
| Files | All 44, one of them in quarantine, are byte for byte what was backed up. The 43 kept ones match the SHA-256 the app recorded; no orphans |
| Deleting a kept file | Refused at the database, as before the restore |
| The app's role | Can be taken, and sees no Association until one is named |

The first run, on 2026-12-21, compared too little. It passed although the restored copy had lost both Storage triggers and had given the public API roles access to the app's tables. The comparison now covers both, and steps 1 and 5 prevent them.

**Not shown, because only a hosted restore can:**

- that a new hosted project accepts the schema dump and `session_replication_role` as `postgres`;
- whether it refuses the roles dump, as #209 found with a bare database image. This local target would have accepted it, so step 1 avoids the question;
- that a new hosted project lets `postgres` put the Storage triggers back, as the migration did;
- how long it takes at real size, over the network;
- the change of address, keys and password, and the app running against the restored copy;
- point-in-time recovery, which Free doesn't have.

Those need a hosted drill into a third, temporary project, with its own approval. It comes before the first schema release (step 5 above), and before the first real Association, as part of #76.

## When something fails

| Failure | Do |
|---|---|
| A bad release, database unchanged | Roll back to the earlier deployment, if its pull request says that is safe |
| A migration fails on staging | Stop. Production isn't touched |
| A migration fails on production | Leave the earlier release serving, and stop. Compare the migration history and schema with what was expected: migrations applied earlier in the same run stay |
| A migration succeeded but is wrong | Write another that corrects it. Restore only if data was lost |
| Data lost or damaged | Stop writes, keep the failed project as it is, and restore into a new one |
| Files lost, database sound | Stop. The rows still exist, and the Storage triggers may refuse putting a file back over one. Not rehearsed: it needs a reviewed step of its own |
| Vercel or Supabase is down | Wait. Don't start a restore because of an outage |
