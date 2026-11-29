# Wayfinder handoff

> Superseded on 2026-11-29 by the Wayfinder map, [#3](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/3). Kept as the record of what seeded it.

The settled decisions and remaining open questions from the 2026-11-28 grilling session, laid out in the shape of a Wayfinder map body. Nothing here is a decision unless it links to an **Approved** entry in `decisions.md`. The destination and the open questions below are proposals for the Wayfinder session to confirm.

## Proposed destination

A first-release specification that `to-spec` can produce without re-interviewing the product owner: the demo path (D-005) inside a first release that can stand in for an Association's statutory website (D-023).

## Notes

- Skills every session should load: `grilling` and `domain-modeling` (vocabulary lives in `GLOSSARY.md`).
- Legal claims cite `docs/legal/florida-720-sources.md` and keep its labels.
- The Mercurius Marketplace repo (`~/projects/mercurius-marketplace-next`) shares the vendor base and the Mercurius Staff, but HOA work never becomes a Marketplace booking (ADR-0002). It also has its own meaning of "job".

## Decisions so far

- [Who uses it](decisions.md): an independent or small-firm Manager does the work, the Board decides, Parcel Owners read (D-004, D-015).
- [Demo path and replacement test](decisions.md): one landscape-maintenance Bid Request goes Bid Comparison → Board Packet → Notice → Bid List and contract, for a fictional Lee County association (D-005, D-007, D-008).
- [Vocabulary](../../GLOSSARY.md): Bid Request, Candidate, Bid, Referral, Selection, Notice, Owner Area and the rest (D-009, D-019, D-027).
- [Publishing authority](decisions.md): the Manager publishes with no in-app approval step; Notices are versioned, never edited in place (D-010, D-011, D-025).
- [Access boundaries](decisions.md): only Notices are public; everything else is in the Owner Area, granted on a roster match (D-013, D-014, D-018).
- [Mercurius Staff boundary](../adr/0001-mercurius-staff-never-see-competing-bids.md): Mercurius Staff never see competing Bids (D-016).
- [Direct contracting and the Referral Fee](../adr/0002-hoa-work-is-contracted-directly-not-booked-on-marketplace.md): the Vendor pays a disclosed first-year Referral Fee only on referred Selections, and nothing reaches the Manager (D-020, D-028 to D-034).
- [Referral sourcing](decisions.md): only approved, active Marketplace Vendors that have accepted the Referral Terms; details copied by hand; a neutral Bid Comparison (D-021, D-022, D-034).
- [First-release scope](decisions.md): what is in (D-023) and what is out (D-024).
- [Legal gate](florida-720-sources.md): counsel reviews L-1 to L-11 before a live Association (D-026).

## Not yet specified

- **Legal review** (task, needs a person): Florida counsel on L-1 to L-11, plus reading § 720.306, § 468.4335, § 617.0832, § 720.309 and § 720.3085, which are cross-referenced but unread.
- **Money**: the Referral Fee rate (D-032) and what the Association pays for Mercurius HOA (D-031).
- **What the Bid Comparison and Board Packet contain**: fields, layout, and the export the Board receives (D-015). A good fit for a prototype ticket.
- **The Owner Area document set**: how the § 720.303(4)(b)1 a–m postings and the retention rules are organised and kept current.
- **Marketplace Vendor details**: which approved-Vendor details exist in Marketplace to copy into a Referral (D-021). A research ticket against the Marketplace repo.
- **Technology**: the stack and hosting, with in-state storage of Official Records (L-7) as a constraint. A Mercurius Technology System session.
- **Design**: a design system for the Public Site, Owner Area and Workspace. A Mercurius Design System session.

## Out of scope

Everything in D-024: records-inspection tracking, e-mailing Notices, a mobile app, assessments and payments, violations and architectural review, elections, accounting, a multi-Association Manager view, Vendor and Board logins, and automated matching.
