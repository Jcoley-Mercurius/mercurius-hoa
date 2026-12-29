# When protected development is ready (HOA-LAUNCH-003)

**Status, 2026-12-29 UTC: in progress.** For the founder, who accepts it, and for the independent reviewer.

HOA-LAUNCH-003 sets up how changes are made, reviewed, released and recovered while production stays closed. It isn't the public opening: that is stage 17, a separate and deferred gate.

Each criterion ends as verified, partly verified, not verified or failed, with its evidence. The work is complete when none has failed and the founder has accepted, in writing, any that isn't verified.

| # | Criterion | State, 2026-12-29 UTC | Left |
|---|---|---|---|
| 1 | **History intact.** #75's record of stages 1–16 for `2b55d13` is unchanged, and nothing cites it as evidence for a later commit | Read 2026-12-29: GitHub marks no comment on #75 as edited. It can't show whether one was deleted | The final review confirms |
| 2 | **Still closed.** Vercel Authentication covers All Deployments, with no bypass, shareable link or exception, and every address asks a signed-out visitor to sign in to Vercel | Verified after every merge and after R2, last on 2026-12-29 at 15:44 UTC | Read again on closing day |
| 3 | **Release proven.** One protected release has passing CI, staging acceptance, an approved commit, the founder's authorisation, a read-back and a rollback statement | Verified by [R2](protected-development.md#r2-the-notice-page-on-a-phone), which promoted the exact commit put on staging. Its staging acceptance has an exception: see [below](#limits-to-accept) | The first digest on R2 |
| 4 | **Merging doesn't release.** Automatic domain assignment is off, shown by a merge that moved no address | Verified by nine merges: #218, #225, #213, #216 and #243 to #247. With staged builds waiting, the digest still ran on R1, on 2026-12-24 and 2026-12-29 | None |
| 5 | **Associations apart.** A person with access to one Association is refused another's pages and files, in CI | Verified: Owners (#218), Managers ([#233](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/233)), and share links, staff and Owners at the Workspace ([#234](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/234)) | None |
| 6 | **Recovery proven locally.** The [rehearsal](recovery.md) passes on the current migrations, and what only a hosted restore can show is listed | Rehearsed on local stacks only, and approved (D-306). Nothing hosted has been restored | The final review confirms. Lossless hosted recovery isn't part of this: it is a separate prerequisite for the first schema release |
| 7 | **Review works.** One change has been through the [pictures](visual-review.md), the independent review and the founder's acceptance, with fictional data only | Verified: [#226](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/226), in #247. 229 pairs of pictures, 6 different, all on the Notice page as intended | None |
| 8 | **Design record settled.** The founder has decided where design standards live | Verified: `mds/` (D-307) | None. Starting it is [#236](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/236) |
| 9 | **Demo accepted.** The demo's checks on staging have results | Accepted by the founder, 2026-12-22 | None |
| 10 | **Nothing unapproved.** No spending, access or credential change without a recorded approval | Nothing found | The final review confirms |
| 11 | **Independent review.** The whole package has been reviewed and the verdict recorded | Not started | Once this page is merged |

**The last gate** is the daily digest of 2026-12-30, 13:00 UTC, the first on R2. Step 3 doesn't close before that run is read, the review is recorded and the founder decides.

## Limits to accept

These aren't passes. The founder accepts each in writing, or Step 3 stays open.

| Limit | Where it continues |
|---|---|
| R2's checks by hand on staging at exactly 320, 390 and 1440 px weren't done: the browser used couldn't set those widths. A check by hand at 1363 px passed, and CI's layout checks passed at all three widths on the same commit, with their known failures still listed | [#222](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/222), [#228](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/228) |
| Recovery is rehearsed on local stacks only. A hosted restore isn't proven, and is needed before the first release that changes the schema | [#237](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/237), [#209](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/209) |
| Whether the app's database connections are encrypted isn't confirmed. It must be before real customer data | [#232](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/232) |
| Not checked on production: publishing a Notice, producing a Board Packet, and downloads | Each writes there and needs its own approval |

If an isolation test finds a real leak, it isn't posted as an issue: it goes to the founder privately first.
