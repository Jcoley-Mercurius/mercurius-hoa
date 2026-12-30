# Protected development and releases (HOA-LAUNCH-003)

**Status: in force, 2026-12-30 UTC.** It carries out D-298 to D-309 in [`docs/product/decisions.md`](../product/decisions.md). Two protected releases are out and accepted: R1, then R2, which production serves now. The founder accepted HOA-LAUNCH-003 on 2026-12-30 [with exceptions](step-3-criteria.md#exceptions-that-stay-open).

For the founder, who approves each release, and for whoever prepares or reviews one.

## Where the launch stands

Stages 1–16 of the [launch runbook](launch-runbook.md) are complete and recorded on [#75](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/75), for one commit and one production deployment:

- commit `2b55d13d237594b94b00df295a1e3304b163b747`;
- production `dpl_JC4Vjy1AtP4SfAj2Skzaz9PoQgdc`; staging `dpl_4Mv6BpBJBJg3iq9zrfdMwEjaapkx`, from `release`.

That is milestone 1, the protected founder demonstration. The record stays as it is. It proves things about that commit and those deployments only; R1 replaced what production serves on 2026-12-23 UTC, and R2 on 2026-12-29. Each brought its own evidence: see [R1](#r1-publishing-a-notice-and-the-board-packets-page-breaks) and [R2](#r2-the-notice-page-on-a-phone).

Stage 17, the public opening, is deferred. It is a separate gate, not a step in this procedure:

- the stage 15 receipt is left to expire unposted at 2026-12-23T04:39:59Z, and nothing later relies on it;
- the launch wizard isn't rerun;
- Vercel Authentication stays on All Deployments, with no bypass, shareable link or exception.

### What stage 15 did and didn't show about Owners

The Owner Area check used Pat Alvarez, the one Owner login in every demo (D-150). It confirms the records shown are scoped to each site **for an Owner with access to both demos**. It does not test tenant membership denial for an Owner who belongs to only one association; no such account was created. That denial is tested on local and CI fixtures only, by `tests/integration/single-association-owner.test.ts` and `tests/e2e/single-association-owner.spec.ts` (PR #218).

## Merging and releasing are separate (D-304)

Vercel's **Auto-assign Custom Production Domains** is off since 2026-12-23. A merge to `main` builds a *staged* production deployment that serves none of our addresses, and only **Promote** moves them.

Ten merges have shown it. The first nine were #218, #225, #213, #216 and #243 to #247. Each built a staged deployment. `app.`, `staff.` and `*.` stayed on R1, protection didn't change, and the daily digest stayed set to call R1. R2's promotion then moved the three addresses and the digest, and rebuilt nothing. #248, merged after it, moved nothing either.

| Question | Answer |
|---|---|
| Which variables does a staged build use? | Production's. It would reach the production database, so it is never used for testing. |
| Can it be opened before promotion? | Its generated address serves no surface, by design (D-119). Only its build result can be checked. Staging is where a change is tried. |
| How do we go back? | Roll back to an earlier production deployment (Vercel's docs, read 2026-12-23). A rollback doesn't restore variables or data. It also turns automatic domain assignment off. **Promoting a deployment to undo a rollback turns it on again**, so the setting is read back after every rollback and promotion, and switched off again if needed. |

Always name the deployment to roll back to. Without a name, Vercel picks the previous one, and whether that can be a staged build never promoted isn't verified.

**The daily digest.** Vercel moves its schedule when a deployment is promoted or rolled back (docs read 2026-12-23). A staged build doesn't: with staged builds waiting, the scheduled runs of 2026-12-24 and 2026-12-29 still used R1, and answered 200. Promoting R2 moved the schedule to R2, and its first run, 2026-12-30 at 13:00:25 UTC, answered 200 with a later staged build waiting.

Since R2, the commit accepted on staging is exactly the commit promoted. R1 was released before this, by merging: what staging accepted and what was released are two commits holding the same files.

## The release procedure

Every release needs all four: passing CI, staging acceptance, an approved commit, and the founder's explicit authorisation. Each hosted step has its own approval on #75, naming the commit. Claude drafts it and reads back the result; the founder approves it and runs it.

```text
draft PRs: CI passes, independent review recorded
  → merge approved                     founder names the PRs
  → staged production build READY      serves none of our addresses
  → push that commit to release        founder approves; staging now serves it
  → staging acceptance                 on the exact commit
  → PROMOTE approved                   founder names commit + deployment
  → promote, then read-only read-back
  → recorded on #75, with the rollback statement
```

`release` moves only forward, never by force. Vercel may not build it when `main` has already built the same commit. That happened on 2026-12-15, and the remedy is in the [runbook](launch-runbook.md#stage-6-when-vercel-doesnt-build-release-2026-12-15).

### Three classes of release

| Class | Meaning | Before promotion | Going back |
|---|---|---|---|
| Presentational | No migration, no new kind of stored data, no change to who sees what | CI; staging look at the affected screens; [visual review](visual-review.md) | Roll back |
| Behaviour | Code only, but it changes what the app does, sends or stores | The above, plus the changed workflow walked on staging | Roll back **only if** it wrote nothing the earlier release can't read. Each PR says which: "none", or a list |
| Schema | Has a migration | Everything above, plus [the recovery procedure](recovery.md): fresh backup, rehearsed restore, staging migrated first | The migration stays. It must only add, and must work with the release before it, so the code can go back without it |

No schema release happens until everything [recovery](recovery.md#before-the-first-release-that-changes-the-schema) lists is done. Migrations are applied by a controlled, recorded step, never by hand, and outside 12:30–14:30 UTC, when the daily digest runs.

### Read-back after each release

Read-only, on the day:

- `app.`, `staff.` and `*.` all serve the promoted deployment, and it holds the approved commit;
- protection is still All Deployments, with no bypass;
- each address answers a signed-out visitor with Vercel's sign-in;
- the variables haven't changed since the approval;
- automatic domain assignment is off again;
- the next daily digest run answered 200;
- on staging, Heron Reach and the other demos are unchanged, apart from what the acceptance wrote.

### Stop

Stop, and tell the founder, if CI fails, staging serves another commit, a page errors, an unexpected e-mail is sent, or anything is reachable without Vercel sign-in. Recovery is a rollback, never a reset or a re-seed.

## First releases

| # | Contents | Class | Notes |
|---|---|---|---|
| R1 | [#220](https://github.com/Jcoley-Mercurius/mercurius-hoa/pull/220) and [#224](https://github.com/Jcoley-Mercurius/mercurius-hoa/pull/224), as one candidate | Behaviour | **Released 2026-12-23 UTC and accepted.** Code only, no migration. See below. |
| R2 | [#247](https://github.com/Jcoley-Mercurius/mercurius-hoa/pull/247), with #218, #225, #213, #216 and #243 to #246 | Presentational | **Released 2026-12-29 UTC and accepted, with an exception.** Only the Notice page changes for the people who use it. See below. Running #216's script is a separate data write, with its own approval each time. |
| Later | [#217](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/217) | Behaviour | Until it ships, never use "Forgot password" on a demo login. |
| Later | The first migration, when one is needed | Schema | See [recovery](recovery.md). |

### R1: publishing a Notice, and the Board Packet's page breaks

| | |
|---|---|
| Released | `109de265772c4e7975cbc2e518e636d0c76aee54` on `main`, merged 2026-12-23 03:08:50 UTC; production `dpl_GmGWFyWoKxEVZG9sfdCDKgrN1PTe` |
| Accepted on staging | `28676872e92fc280cdc75dfb4e004755be5e490f`: `main` at `2b55d13`, then #220 (`b74b8c1`), then #224 |
| Why together | #224 is built on #220, and staging runs both. Until R1, production had the code that failed Publish Notice on staging. |
| Changes | Publish Notice and the other Notice actions load without the PDF browser. The packet's neutrality statement stays whole, with its citation. |
| CI | #220 and #224 both pass at these commits |
| Staging | `release` and the three staging addresses serve it, since 2026-12-22 |
| Data the earlier release can't read | None. Board Packets already produced are stored files and don't change. |
| Rollback | Production: back to `dpl_JC4Vjy1AtP4SfAj2Skzaz9PoQgdc`. Not used. Publish Notice would very probably fail again. |

**One merge, not two.** A merge was still a release then. So #224 merged into #220's branch first, and #220 then merged to `main` once. The released commit isn't the accepted one, but both hold the same files: tree `8e079d12517a185a905dc10bfb1bc6f2236b9b4a`.

**Read-back, 2026-12-23 UTC.** At the start, 30 and 60 minutes, and again at 14:04 after the digest: the three production addresses served R1; All Deployments was on with no bypass; six addresses asked a signed-out visitor for Vercel sign-in; variables, project settings, domains and staging were unchanged. No runtime errors, and no request answered 500 or above in the first hour. The digest ran at 13:00:25 and answered 200.

**Accepted with these limits.** Not done on production: publishing a Notice, producing a Board Packet, and the printable Notice and mailing list downloads, which passed on staging only; and the Workspace sign-in form with a fresh Manager sign-in.

Known and not blocking: layout faults [#226](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/226) to [#229](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/229), which R1 neither causes nor fixes. R2 fixes #226.

### R2: the Notice page on a phone

| | |
|---|---|
| Released | `89a7cc1cf34b6d30f5b26a66c052429042aa7912`, promoted 2026-12-29 14:36:48 UTC; production `dpl_Eoy1uUwQ8okHxScvW19W9zDFLaML` |
| Accepted on staging | The same commit, on `dpl_EWSJHaM2cb5NGz45CK1Xf1RUHvTp`, with the exception below |
| Changes | The Notice page fits a phone's window, and its wide tables scroll inside their own boxes |
| CI | Passed on `main` at this commit (run 52377493822) |
| Data the earlier release can't read | None |
| Rollback | R1, `dpl_GmGWFyWoKxEVZG9sfdCDKgrN1PTe`. Not used |

**Read-back, 2026-12-29 UTC.** At the start, 30 and 60 minutes: the three production addresses served R2; All Deployments was on with no bypass; six addresses asked a signed-out visitor for Vercel sign-in; automatic domain assignment was off; variables, domains and staging were unchanged. No request answered 500 or above in the first hour. At 15:42 a Manager signed in afresh and opened a published Notice. The first digest on R2 ran on 2026-12-30 at 13:00:25 and answered 200, with no error logged; nothing had changed when read again at 14:17.

**Exception, not verified.** The check by hand on staging at exactly 320, 390 and 1440 px wasn't done, because the browser used couldn't set those widths. It stays open on [#222](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/222). A check by hand at 1363 px passed, and so did CI's layout checks at all three widths, with their known failures still listed ([#228](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/228)).

**Not done on production:** publishing a Notice, producing a Board Packet, and downloads. The full record is on [#75](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/75#issuecomment-8191383186).

## Protections (D-303, D-305)

In force on GitHub since 2026-12-23, with no bypass for anyone.

| Rule | On | Why |
|---|---|---|
| Changes only through a pull request | `main` | No commit is pushed directly |
| `check` and `launch-wizard` must pass | `main`, `release` | Neither holds an untested commit |
| The branch must be up to date with `main` | `main` | What CI tested is what merges. Costs another CI run when `main` moves |
| Merge commits only | `main` | The accepted commit stays in the history |
| No force-push or deletion | `main`, `release` | Keeps the record. Undoing a staging change means a new commit |

The independent review and the founder's acceptance are written steps (D-305).

**Release record.** One comment on #75 for each release: commit and tree; CI run; staging deployment and acceptance; reviewer and verdict; release class; data the earlier release can't read; rollback deployment; the founder's authorisation; read-back result.

**Verification gates.** CI, then independent review, then staging acceptance on the exact commit, then the founder's authorisation, then the read-back. A gate that wasn't run is written down as not run.

## Gates

Passing one says nothing about the next.

| Gate | Opens | Needs |
|---|---|---|
| **Product readiness** | A launch decision, and design work on a trusted base | The demo accepted on staging; this procedure used at least once; recovery approved and rehearsed locally; [Step 3's criteria](step-3-criteria.md) accepted, which they were on 2026-12-30, with exceptions |
| **Public demonstration** (stage 17) | The demo without Vercel sign-in | the `www.` check from #210; #219's form blocked or fixed; a new security acceptance of the deployment then serving; a new receipt; the founder's separate approval |
| **First customer** | A real Association | Everything under "First real customer" in the [runbook](launch-runbook.md#blockers): paid database backups, #76 with a timed restore, virus scanning, monitoring, controlled migrations, #198, #200, removal of the old keys. Also the manual keyboard and screen-reader pass (D-166), and the open items in `decisions.md` |
