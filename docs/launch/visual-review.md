# Visual review of a pull request (HOA-LAUNCH-003B)

**Status: approved, 2026-12-23 (D-307).** The before and after pictures it describes aren't built yet ([#235](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/235)). For whoever writes or reviews a change people can see.

Pull request previews can't be used: a generated Vercel address serves none of our surfaces (D-119). So screens are reviewed from pictures CI takes of a local copy, and then on staging before release.

## From a problem to an approved design

1. **Start from a ticket** that already has the problem, its evidence and what "done" means. Take the *before* pictures: the affected screens at 390 px and 1440 px.
2. **Prototype in v0**, only when the answer isn't already settled by an approved rule or an existing pattern. Fictional Heron Reach content only, never anything copied from production or a hosted demo. One or two options, each at both widths.
3. **The founder chooses.** A choice that would be reused elsewhere is recorded in the design record (below) before any code. A v0 prototype is a reference: its code isn't copied in, and an approved rule wins over it.
4. **Claude builds it** from the approved rules. A reusable choice the record doesn't cover is a gap: it goes back to step 3, not into the code.
5. The pull request then follows the path below, with the *after* pictures beside the *before* ones: same screens, data and widths.

A small fault that an existing pattern already answers skips steps 2 and 3. The founder still approves the approach on the ticket.

## Where design decisions are kept

`mds/` in this repository (D-307), one gate at a time. Not started: [#236](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/236).

- `mds/MDS-PROJECT-STATE.yaml` holds each decision as proposed or approved. Only approved ones bind code.
- It decides look, components, layout, interaction and accessibility. `docs/product/decisions.md` still decides what the product does, and wins a conflict until it is changed.
- The repository is public, so it holds design rules only. Hosted pictures and working prototypes stay outside it.

## The path

1. **The pull request.** CI starts the same local copy the browser tests use and photographs the screens the change touches, before and after, at 390 and 1440 px. The pictures never block a merge by themselves.
2. **The pictures.** Uploaded as a CI artifact kept 14 days, with an index: surface, who is signed in, data used, route, size, commit, UTC time.
3. **Independent review.** Codex reviews standards, spec, security, accessibility and the match to the approved design, on the exact commit, and records APPROVED, APPROVED WITH CONDITIONS or BLOCKED. Claude wrote the change, so another Claude model's opinion doesn't count as independent.
4. **The founder looks** at the pictures and accepts or returns them in the pull request.
5. **Staging**, as part of the [release](protected-development.md#the-release-procedure): the same screens on the exact commit, at `app.`, `staff.` and `heronreach-demo.staging.`.

Which screens a change needs: those of the surface it edits. A change to a shared file (`globals.css`, `src/components/`) needs all of them.

## The screens

| Surface | Screens | Signed in as |
|---|---|---|
| Public Site | Homepage, Notices Page, access request, accessibility, sign-in | Nobody |
| Owner Area | All seven pages; "No Owner Area access" | Pat; an Owner of one Association only |
| Workspace | Needs attention, Bid Request, Bid Comparison, Notice with Board Packet, Contracts, Association documents, Roster, Association record | The presenter |
| Board | The Board Packet share page; the PDF's first and comparison pages | Nobody |
| Staff Console | Associations, Referral Requests, Vendors | Morgan Reyes |
| Shared | Sign-in, code, invitation, password reset, errors, empty states | As needed |

Sizes: 390 and 1440 px for every change; 360, 768 and 1280 px as well for the first full set and for changes to shared files. Data: the Heron Reach seed, and a Chapter 718 Association built by the tests, because no 718 demo exists. The demo seed doesn't change for this.

## Rules

- **The repository is public, and so are its CI artifacts.** Pictures hold fictional data only. No picture of a hosted demo goes in the repository, an issue, a pull request or an artifact.
- Concepts from v0 or Fable use fictional content and are references, not code. An approved design-system rule wins over a concept.
- No product analytics or session replay (D-130).

## What the pull request template adds

```markdown
## Visual review
- Surfaces touched: none / list
- Before and after, 390 and 1440 px: <artifact link>
- Design decision: none needed / its entry in `mds/`
- Codex: APPROVED / APPROVED WITH CONDITIONS / BLOCKED, with a link
- [ ] Founder has accepted the pictures
- Release class: presentational / behaviour / schema
- Data written that the earlier release can't read: none / list
```

## To build it

One pull request, [#235](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/235). [#225](https://github.com/Jcoley-Mercurius/mercurius-hoa/pull/225), merged on 2026-12-24 UTC, already photographs the demo path at 390 and 1440 px and keeps the pictures as a CI artifact, so extend it rather than build a second suite: the missing surfaces, the Chapter 718 Association, a list mapping folders to screens, the same pictures from `main` for the *before*, and the template above. It changes nothing the app serves.

## Existing tickets

No new ticket is needed for the faults already found.

| Ticket | What | v0? | Order |
|---|---|---|---|
| [#226](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/226) Notice page scrolls sideways | Layout fault, P2 | No | First: the workflow's trial run (D-307) |
| [#227](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/227) Contracts page scrolls sideways | Layout fault, P2 | No | Second. Check the other scroll boxes at the same time |
| [#228](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/228) Bid Request state cut off | Layout fault, P3 | Only if a longer title can't fit | After #226: same file |
| [#229](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/229) Focus outline cut off | Accessibility, P3 | No | Any time |
| [#230](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/230) "(optional)" label | Wording, P3 | No | Any time |
| [#231](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/231) "§" at a line's end | Text, P3 | No | Last: it touches every surface |
| [#222](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/222) Phone and keyboard check | Part C, by hand on staging | No | After #226 to #229, so it checks the fixed screens |
| [#201](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/201) Association logo | A feature with stored data, not a review fault | Yes, for the header | Its own release, after the header's rule is approved |

The checks from #225 list #226 to #229 as known failures. Each fix removes its own lines there, which is how CI proves it.
