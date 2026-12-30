# When protected development is ready (HOA-LAUNCH-003)

**Status: complete with exceptions, accepted by the founder on 2026-12-30.** Five criteria are verified and six partly verified. None failed.

HOA-LAUNCH-003 set up how changes are made, reviewed, released and recovered while production stays closed. It isn't the public opening: that is stage 17, a separate gate, and it stays deferred.

Each criterion ends as verified, partly verified, not verified or failed. **Partly verified isn't a pass:** the founder accepted those six knowing what is missing.

| # | Criterion | State, 2026-12-30 | Evidence, and what is missing |
|---|---|---|---|
| 1 | **History intact.** #75's record of stages 1–16 for `2b55d13` is unchanged, and nothing cites it as evidence for a later commit | **Partly verified** | GitHub marks no comment on #75 as edited. It can't show whether one was deleted |
| 2 | **Still closed.** Vercel Authentication covers All Deployments, with no bypass, shareable link or exception, and every address asks a signed-out visitor to sign in to Vercel | **Verified** | Read after every merge and after R2, last on 2026-12-30 at 14:17 UTC |
| 3 | **Release proven.** One protected release has passing CI, staging acceptance, an approved commit, the founder's authorisation, a read-back and a rollback statement | **Partly verified** | [R2](protected-development.md#r2-the-notice-page-on-a-phone) promoted the exact commit put on staging, and its first daily digest passed. Missing: the checks by hand on staging at 320, 390 and 1440 px |
| 4 | **Merging doesn't release.** Automatic domain assignment is off, shown by a merge that moved no address | **Verified** | Ten merges: #218, #225, #213, #216, #243 to #247 and #248. With staged builds waiting, the digest still ran on the released deployment |
| 5 | **Associations apart.** A person with access to one Association is refused another's pages and files, in CI | **Verified** | Owners (#218), Managers ([#233](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/233)), and share links, staff and Owners at the Workspace ([#234](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/234)). In CI only: two separate Owners weren't tried on a hosted site |
| 6 | **Recovery proven locally.** The [rehearsal](recovery.md) passes on the current migrations, and what only a hosted restore can show is listed | **Partly verified** | Rehearsed on local stacks on 2026-12-24. The run's original output wasn't kept, so the reviewer couldn't confirm it independently. Nothing hosted has been restored |
| 7 | **Review works.** One change has been through the [pictures](visual-review.md), the independent review and the founder's acceptance, with fictional data only | **Verified** | [#226](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/226), in #247. 229 pairs of pictures, 6 different, all on the Notice page as intended |
| 8 | **Design record settled.** The founder has decided where design standards live | **Verified** | `mds/` (D-307). Starting it is [#236](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/236) |
| 9 | **Demo accepted.** The demo's checks on staging have results | **Partly verified** | Accepted by the founder with exceptions, 2026-12-22. Missing: the Board Packet question asked again since its fix, and complete phone and keyboard checks |
| 10 | **Nothing unapproved.** No spending, access or credential change without a recorded approval | **Partly verified** | This project's recorded hosting changes match their approvals. Some account-level items outside this project aren't settled |
| 11 | **Independent review.** The whole package has been reviewed and the verdict recorded | **Partly verified** when the founder accepted it | Reviewed at `78af9bb`: approved with conditions. The verdict was [recorded on #75](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/75#issuecomment-8224391765) after the acceptance |

## How it closed

1. **The independent review** of `78af9bb`, on 2026-12-29: approved with conditions.
2. **The first daily digest on R2** ran on 2026-12-30 at 13:00:25 UTC and answered 200, with no error logged. Read again afterwards, protection, addresses, variables and domains were unchanged, and the next digest is set to call R2.
3. **The founder accepted Step 3 in writing** on 2026-12-30, with exceptions, and with the difference between verified and partly verified kept. The full statement is kept privately; the exceptions that can be public are below.
4. **The review was [recorded on #75](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/75#issuecomment-8224391765)**, with the founder's separate approval.

## Exceptions that stay open

These aren't passes. Closing Step 3 doesn't close them. This table summarises the public ones: the founder's written acceptance is the full list, and also holds a few that are kept privately.

| Exception | Where it continues |
|---|---|
| R2's checks by hand on staging at exactly 320, 390 and 1440 px weren't done: the browser used couldn't set those widths. A check by hand at 1363 px passed, and CI's layout checks passed at all three widths on the same commit, with their known failures still listed | [#222](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/222) |
| Known layout faults remain. A green CI run accepts the listed ones | [#227](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/227), [#228](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/228) |
| No hosted restore is proven. **Lossless hosted recovery is required before any release that changes the schema** | [#237](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/237), [#209](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/209) |
| Whether the app's database connections are encrypted isn't confirmed. It must be before real customer data | [#232](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/232) |
| Not tried on production: publishing a Notice, producing a Board Packet, and downloads | Publishing and producing write there; each check needs its own approval |
| Separation of two Owners was tested in CI, not on a hosted site | Not scheduled |
| The demo's Board Packet question hasn't been asked again since its fix, and its phone and keyboard checks were partial | The founder; [#222](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/222) |
| The daily digests of 2026-12-25 to 2026-12-28 weren't read. Those of 2026-12-24 and 2026-12-29 passed on R1 | Not scheduled |
| Review and release authorisation are written steps. GitHub requires no approving review, and a Vercel team member with production access can promote | Accepted with D-305 |
| GitHub can't show whether a comment on #75 was deleted | Accepted limit |
| Some account-level items outside this project aren't settled | Kept privately by the founder |

## What this doesn't authorise

No merge, release, production change or schema change follows from it, and it doesn't open the site. Each needs its own approval, and stage 17 stays deferred.

If an isolation test finds a real leak, it isn't posted as an issue: it goes to the founder privately first.
