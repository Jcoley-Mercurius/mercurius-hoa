# When protected development is ready (HOA-LAUNCH-003)

**Status, 2026-12-24 UTC: in progress.** For the founder, who accepts it, and for the independent reviewer.

HOA-LAUNCH-003 sets up how changes are made, reviewed, released and recovered while production stays closed. It isn't the public opening: that is stage 17, a separate and deferred gate.

Each criterion ends as verified, partly verified, not verified or failed, with its evidence. The work is complete when none has failed and the founder has accepted, in writing, any that isn't verified.

| # | Criterion | State, 2026-12-24 UTC | Left |
|---|---|---|---|
| 1 | **History intact.** #75's record of stages 1–16 for `2b55d13` is unchanged, and nothing cites it as evidence for a later commit | Not checked again yet | The final review reads #75 |
| 2 | **Still closed.** Vercel Authentication covers All Deployments, with no bypass, shareable link or exception, and every address asks a signed-out visitor to sign in to Vercel | Verified after the last merge | Read again at the final review |
| 3 | **Release proven.** One protected release has passing CI, staging acceptance, an approved commit, the founder's authorisation, a read-back and a rollback statement | Verified by [R1](protected-development.md#r1-publishing-a-notice-and-the-board-packets-page-breaks), with one difference: it was released by a merge, so the accepted and released commits differ and hold the same files | The founder accepts the difference. The next release promotes the accepted commit itself |
| 4 | **Merging doesn't release.** Automatic domain assignment is off, shown by a merge that moved no address | Verified by four merges: #218, #225, #213, #216 | One scheduled digest run on the serving deployment |
| 5 | **Associations apart.** A person with access to one Association is refused another's pages and files, in CI | Verified: Owners (#218), Managers ([#233](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/233)), and share links, staff and Owners at the Workspace ([#234](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/234)) | None |
| 6 | **Recovery proven locally.** The [rehearsal](recovery.md) passes on the current migrations, and what only a hosted restore can show is listed | Rehearsed on local stacks only, and approved (D-306). Nothing hosted has been restored | The final review confirms. Lossless hosted recovery isn't part of this: it is a separate prerequisite for the first schema release |
| 7 | **Review works.** One change has been through the [pictures](visual-review.md), the independent review and the founder's acceptance, with fictional data only | Not met | [#235](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/235), then [#226](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/226) |
| 8 | **Design record settled.** The founder has decided where design standards live | Verified: `mds/` (D-307) | None. Starting it is [#236](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/236) |
| 9 | **Demo accepted.** The demo's checks on staging have results | Accepted by the founder, 2026-12-22 | None |
| 10 | **Nothing unapproved.** No spending, access or credential change without a recorded approval | Nothing found | The final review confirms |
| 11 | **Independent review.** The whole package has been reviewed and the verdict recorded | Not started | After the rest |

If an isolation test finds a real leak, it isn't posted as an issue: it goes to the founder privately first.
