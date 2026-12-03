# Mercurius HOA

A web app for Florida homeowners' associations governed by Chapter 720. It gives the association the website the statute requires, and gives its community association manager one place to source, compare and publish vendor bids. It is a Mercurius product and connects to Mercurius Marketplace, which is one source of vendors.

## What it does

- **Public site.** A conspicuous Notices page for board and members' meeting notices and their agendas, readable by anyone.
- **Owner area.** A protected area holding the documents the statute requires to be posted, such as governing documents, budgets, contracts and the list of bids received. Access is granted only to parcel owners on the association's roster.
- **Manager workspace.** Where the manager gathers bids from incumbents, e-mail and Mercurius Marketplace referrals, prepares a neutral side-by-side comparison for the board, and publishes notices and documents.

The association signs its contract directly with the vendor it chooses. Work is never booked or paid through Mercurius Marketplace.

## Status

Building the first release. There is no pilot association. The walking skeleton is in place: the Heron Reach demo homepage is served from its own address, and the first release is being built ticket by ticket from the spec in [#27](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/27).

## Local development

You need Node 24 and Docker.

```sh
npm install
npm run db:start                 # Postgres only, through the Supabase CLI
npm run db:reset && npm run seed # a fresh database holding the Heron Reach demo
npm run dev
```

Then open <http://heronreach-demo.localhost:3000>. `app.localhost` is the Workspace and `staff.localhost` is the Staff Console.

To sign in to the Workspace locally, seed a presenter login: set `SEED_PRESENTER_NAME`, `SEED_PRESENTER_EMAIL` and `SEED_PRESENTER_PASSWORD` before `npm run seed`, then sign in at <http://app.localhost:3000> and enrol an authenticator app. To sign in to the demo's Owner Area as Pat Alvarez, set `SEED_PAT_ALVAREZ_PASSWORD` too, then sign in at <http://heronreach-demo.localhost:3000/sign-in> as `pat.alvarez@example.com`. Without `RESEND_API_KEY`, e-mail such as invitations and password resets is written to the dev server's log. `.env.example` lists every setting.

`npm run check` is the one gate: lint, types, Vitest, pgTAP, build and Playwright with axe. Its Playwright step resets the local database. After a migration changes, run `npm run db:types` to regenerate the Kysely types.

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs `npm run check` on a fresh local Supabase stack for every pull request and every push to `main`. Wait for it to pass before merging. When a run fails, its Playwright report is attached to the run as an artifact. To make it a required check, add the `check` job to a branch protection rule for `main` (Settings → Branches); with that on, GitHub's auto-merge can merge a pull request once it passes.

## Docs

| Where | What |
| --- | --- |
| [`GLOSSARY.md`](GLOSSARY.md) | The project's vocabulary: Bid Request, Candidate, Referral, Notice, Owner Area and the rest |
| [`docs/product/decisions.md`](docs/product/decisions.md) | The decision log. Only its **Approved** section is settled |
| [`docs/adr/`](docs/adr/) | Architecture decision records for choices that are hard to reverse |
| [`docs/legal/florida-720-sources.md`](docs/legal/florida-720-sources.md) | Cited text of the Florida statutes the product relies on, with each point labelled as a statutory requirement, a product choice, or an interpretation needing legal review |
| [`docs/product/wayfinder-handoff.md`](docs/product/wayfinder-handoff.md) | The starting point for planning the first release |
| [`AGENTS.md`](AGENTS.md), [`docs/agents/`](docs/agents/) | Instructions for coding agents working in this repo |

The legal notes are working readings for product design, not legal advice. Each interpretation they flag goes to Florida counsel before the product is used by a live association.

## Planning and issues

Work is tracked in [GitHub Issues](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues).

- Planning uses a Wayfinder map, an issue labelled `wayfinder:map`, with each open decision as a child ticket labelled `wayfinder:research`, `wayfinder:prototype`, `wayfinder:grilling` or `wayfinder:task`.
- Implementation issues use the triage labels `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human` and `wontfix`.
