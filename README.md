# Mercurius HOA

A web app for Florida homeowners' associations governed by Chapter 720. It gives the association the website the statute requires, and gives its community association manager one place to source, compare and publish vendor bids. It is a Mercurius product and connects to Mercurius Marketplace, which is one source of vendors.

## What it does

- **Public site.** A conspicuous Notices page for board and members' meeting notices and their agendas, readable by anyone.
- **Owner area.** A protected area holding the documents the statute requires to be posted, such as governing documents, budgets, contracts and the list of bids received. Access is granted only to parcel owners on the association's roster.
- **Manager workspace.** Where the manager gathers bids from incumbents, e-mail and Mercurius Marketplace referrals, prepares a neutral side-by-side comparison for the board, and publishes notices and documents.

The association signs its contract directly with the vendor it chooses. Work is never booked or paid through Mercurius Marketplace.

## Status

Planning. There is no application code yet and no pilot association. The first release and its demo are defined in the product docs below. The app scaffold, specification and implementation come next.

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
