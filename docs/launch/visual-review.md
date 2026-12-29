# Visual review of a pull request (HOA-LAUNCH-003B)

**Status: approved, 2026-12-23 (D-307).** CI takes the before and after pictures it describes ([#235](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/235)); the trial change ([#226](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/226)) has been through the whole workflow and is in [R2](protected-development.md#r2-the-notice-page-on-a-phone). For whoever writes or reviews a change people can see.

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

1. **The pull request.** The `pictures` job, for a pull request into `main`, builds the app twice, from `main` and from the pull request merged into it. It photographs the screens the change touches on each, at 390 and 1440 px. It isn't a required check, so the pictures never block a merge by themselves.
2. **The pictures.** One CI artifact, `before-and-after-pictures`, kept 14 days and linked from the job's summary. Its `index.html` puts before and after side by side with the surface, who is signed in, data used, route, size, commit and UTC time, says which pairs differ, and lists every picture that is missing and why. The job doesn't fail for one; it shows a warning with the counts. `index.json` holds the same for a program.
3. **Independent review.** Codex reviews standards, spec, security, accessibility and the match to the approved design, on the exact commit, and records APPROVED, APPROVED WITH CONDITIONS or BLOCKED. Claude wrote the change, so another Claude model's opinion doesn't count as independent.
4. **The founder looks** at the pictures and accepts or returns them in the pull request.
5. **Staging**, as part of the [release](protected-development.md#the-release-procedure): the same screens on the exact commit, at `app.`, `staff.` and `heronreach-demo.staging.`.

Which screens a change needs: those of the surface it edits. A change to a shared file needs all of them. Shared means anything the app is built from that isn't one surface's own folder: `globals.css`, `src/components/`, `src/lib/`, `src/server/`, the seed, migrations, packages. So does a change to how the pictures are taken, or to a test helper that uses. A change to none of these has no pictures, and the index says so. The list is `tests/pictures/screens.ts`.

## The screens

| Surface | Screens | Signed in as |
|---|---|---|
| Public Site | Homepage, Notices Page, access request, accessibility, sign-in, code, invitation | Nobody |
| Owner Area | All seven pages; "No Owner Area access" | Pat; a Unit Owner at Mangrove Key only |
| Workspace | Needs attention, Bid Request, Bid Comparison, Notice with Board Packet, a draft Notice, Contracts, Association documents, Roster, Association record; sign-in, a refused sign-in, code, invitation, password reset | A Manager; nobody |
| Board | The Board Packet share page, and a link that isn't valid; the PDF's first and comparison pages | Nobody |
| Staff Console | Associations, Referral Requests, Vendors; sign-in | A test staff member: Morgan Reyes can't sign in (D-152) |
| Shared | An address with no website | Nobody |

Sizes: 390 and 1440 px for every change; 360, 768 and 1280 px as well for the first full set and for changes to shared files. The Notice page is also taken at 320 and 768 px every time ([#226](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/226)). Data: the Heron Reach seed, with its next Notice published and a Board Packet made, and Mangrove Key, a Chapter 718 Association built by the tests, because no 718 demo exists. The demo seed doesn't change for this. Both sides use the same reset moment, each in a new database under its own migrations.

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

The template is `.github/pull_request_template.md`.

## How the pictures are taken

`.github/workflows/pictures.yml` runs `tests/pictures/run.ts`, with no secrets:

- **Choose.** The changed files pick the surfaces, and the plan of every picture is written down first. A picture that can't be taken is then a line in the index, not a gap.
- **Take.** For each side: build, reset the local database, make the test data, photograph. `main` is photographed by the pull request's code in `tests/pictures/`, but with `main`'s own app, commands, seed and test helpers.
- **Compare.** Screens are found by what the test data made, not by id, because ids differ between two databases. A pair marked different may differ only in a time shown.

It is a separate suite from the end-to-end tests: those must run once, on one build, and pass; this runs on two builds, judges nothing and mustn't fail them. It uses their server settings and helpers.

To add a screen, add a line to `tests/pictures/screens.ts`. It changes nothing the app serves.

## Existing tickets

No new ticket is needed for the faults already found.

| Ticket | What | v0? | Order |
|---|---|---|---|
| [#226](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/226) Notice page scrolls sideways | Layout fault, P2 | No | **Done**, in #247: the workflow's trial run (D-307) |
| [#227](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/227) Contracts page scrolls sideways | Layout fault, P2 | No | Next. Check the other scroll boxes at the same time |
| [#228](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/228) Bid Request state cut off | Layout fault, P3 | Only if a longer title can't fit | Any time |
| [#229](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/229) Focus outline cut off | Accessibility, P3 | No | Any time |
| [#230](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/230) "(optional)" label | Wording, P3 | No | Any time |
| [#231](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/231) "§" at a line's end | Text, P3 | No | Last: it touches every surface |
| [#222](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/222) Phone and keyboard check | Part C, by hand on staging | No | After #227 to #229, so it checks the fixed screens. It also takes on R2's checks at exactly 320, 390 and 1440 px |
| [#201](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/201) Association logo | A feature with stored data, not a review fault | Yes, for the header | Its own release, after the header's rule is approved |

The checks from #225 list #227 to #229 as known failures. Each fix removes its own lines there, which is how CI proves it.
