# Decisions

Product decisions for Mercurius HOA. Terms in **bold** are defined in `GLOSSARY.md`. Legal points cite `docs/legal/florida-720-sources.md`.

**Approved** holds only what the product owner has explicitly confirmed. Everything else lives under **Proposed / Open** until confirmed.

## Approved

| ID | Date | Decision |
| --- | --- | --- |
| D-001 | 2026-11-28 | Doc locations: `AGENTS.md` for agent instructions; `GLOSSARY.md` (vocabulary only) and `docs/adr/` at the root; `docs/legal/florida-720-sources.md` for cited statute text; this file for the decision log; GitHub Issues for the issue tracker and Wayfinder map, with default triage labels. |
| D-002 | 2026-11-28 | No pilot **Association** is lined up. Build the software first. |
| D-003 | 2026-11-28 | Vendors from Mercurius Marketplace are a core sourcing channel, because Mercurius HOA is a Mercurius product. |
| D-004 | 2026-11-28 | The primary user is a **Manager** at an independent or small management firm that has no portfolio portal. The **Board** is the deciding authority. **Parcel Owners** read. |
| D-005 | 2026-11-28 | The demo follows one common-area **Bid Request** end to end, in this order: (A) the **Manager** gathers the incumbent's quote, e-mailed bids and Mercurius candidates into one comparison the **Board** can act on; (B) publishes the board meeting notice and agenda to the Notices page; (C) after bidding closes, posts the list of bids received and the signed contract. Owner credential requests are not in the demo. The replacement test: the **Manager** produces a **Board Packet** and a published **Notice** they would send unedited, and names the e-mail, spreadsheet or website step they would stop doing. |
| D-006 | 2026-11-28 | The glossary is `GLOSSARY.md`, superseding `CONTEXT.md` in D-001, because the installed skills read `GLOSSARY.md`. |
| D-007 | 2026-11-28 | The demo **Association** is fictional: a Lee County Chapter 720 association of about 120 parcels. |
| D-008 | 2026-11-28 | The demo **Bid Request** is an annual common-area landscape maintenance contract with an **Incumbent**, priced above 10% of the annual budget including reserves, so competitive bids are required (§ 720.3055(1)). |
| D-009 | 2026-11-28 | Vocabulary approved as written in `GLOSSARY.md`: **Bid Request**; **Vendor**, **Candidate**, **Bid**, **Incumbent**; **Mercurius Staff** and **Referral** (the word "operator" is retired); **Parcel Owner**, **Board Meeting**, **Members' Meeting**; **Public Site**, **Notices Page**, **Owner Area**, **Workspace**, **Official Record**, **Publish**, **Notice**, **Board Packet**, **Bid Comparison**. A **Candidate** with no price has no **Bid** and is left off the posted list of bids; an **Incumbent**'s "same price as last year" e-mail is a **Bid**. |
| D-010 | 2026-11-28 | The **Manager** may **Publish** any **Notice** or required document with no **Board** approval step in the app. Each publication records who published it, when, and the name of the authorising director (typed, not a director login). |
| D-011 | 2026-11-28 | A published **Notice** is never edited in place. A correction is a new version, and earlier versions and the original publish time stay visible. Withdrawing a **Notice** requires a stated reason. |
| D-012 | 2026-11-28 | The **Manager** records the **Board**'s **Selection** on the **Bid Request** (the **Vendor** and the meeting date). The minutes remain the record of the vote; the app does not tally votes or ask why the lowest **Bid** was not chosen. |
| D-013 | 2026-11-28 | After bidding closes, the **Manager** publishes a **Bid List** (each **Vendor**, amount and date received) to the **Owner Area**. **Bid** documents stay in the **Workspace** as **Official Records** and are not published. |
| D-014 | 2026-11-28 | Only the **Notices Page** (each **Notice** and its agenda) is on the **Public Site**. Every other required posting, including documents attached to a **Notice**, is in the **Owner Area**; the public **Notice** links to them behind a login. |
| D-015 | 2026-11-28 | In the first release only the **Manager** uses the **Workspace**. The **Board** receives the **Board Packet** as an export or share link. A director who owns a parcel uses the **Owner Area** as a **Parcel Owner**. |
| D-016 | 2026-11-28 | **Mercurius Staff** see only what a **Referral** needs: each **Bid Request**'s scope, general location and timeline, plus their own **Referrals** and those **Candidates**' **Bids**. They never see the **Owner Area**, the roster, other **Candidates**' **Bids**, or the **Bid Comparison**. See ADR-0001. |
| D-017 | 2026-11-28 | **Vendors** do not log in during the first release. The **Manager** records each **Bid** received and attaches the original file; **Mercurius Staff** do the same for **Bids** from their **Referrals**. |
| D-018 | 2026-11-28 | **Owner Area** access goes only to **Parcel Owners** the **Manager** matches against the roster, with one login per owner (joint owners each get one). There is no self-serve identity check, and tenants and other residents get no access. |
| D-019 | 2026-11-28 | "Job" is renamed **Bid Request** in every document, because on Mercurius Marketplace "job" means matched, booked work. Earlier entries in this log have been reworded to match. |
| D-020 | 2026-11-28 | Work on a **Bid Request** never becomes a Mercurius Marketplace booking. The **Association** contracts with and pays its **Vendor** directly. When the **Selection** is a Mercurius Marketplace **Vendor**, Mercurius must be able to collect its cut, which the **Vendor** pays to Mercurius. The fee's terms are set in D-027 to D-034. See ADR-0002. |
| D-021 | 2026-11-28 | Only **Vendors** that are approved and active on Mercurius Marketplace can be **Referred**. The first release has no data connection: **Mercurius Staff** copy the **Vendor**'s details into the **Referral**. Every **Candidate** shows its source (referred by Mercurius, **Incumbent**, or added by the **Manager**), including in the **Bid Comparison**. When no Marketplace **Vendor** fits, Mercurius HOA says so plainly. |
| D-022 | 2026-11-28 | The **Bid Comparison** is neutral: no ranking, no score, no recommended **Vendor**. The **Manager** may add notes. |
| D-023 | 2026-11-28 | The first release can stand in for the **Association**'s statutory website. It includes the demo path; every required posting in § 720.303(4)(b)1 a–m, in the **Owner Area**; **Members' Meeting** and **Board Meeting** **Notices**; the records-retention rules (§ 720.303(4)(c)); and roster-matched **Owner Area** access (D-018). |
| D-024 | 2026-11-28 | Out of the first release: tracking records-inspection requests; e-mailing **Notices** to owners; a mobile app; assessments and payments; violations and architectural review; elections and voting; accounting; a multi-**Association** view for a **Manager**; **Vendor** and **Board** logins; automated matching. |
| D-025 | 2026-11-28 | Each **Notice** shows its statutory deadline for its meeting type (48 hours for a **Board Meeting**; 14 days for a **Board Meeting** on special assessments or parcel-use rules; 14 days for a **Members' Meeting**, with its documents due 7 days before). The app warns when a **Notice** is late but never refuses to **Publish**. |
| D-026 | 2026-11-28 | The demo runs on the working readings in `docs/legal/florida-720-sources.md`. Every listed interpretation goes to Florida counsel before a live **Association**. L-7 (in-state storage) is a constraint the technology session must address. |
| D-027 | 2026-11-28 | Mercurius's cut is named the **Referral Fee**. |
| D-028 | 2026-11-28 | The **Vendor** pays the **Referral Fee** to Mercurius. The **Bid** is the **Vendor**'s full price to the **Association**; the fee is never itemised to the **Association**, and **Association** money never passes through Mercurius. |
| D-029 | 2026-11-28 | A **Referral Fee** is owed only when the **Selection** came from a **Referral**. A Marketplace **Vendor** that is the **Incumbent**, or that the **Manager** added from their own contacts, owes nothing. A **Referral** of a **Vendor** that is already the **Incumbent** is refused. |
| D-030 | 2026-11-28 | The **Bid Comparison** and **Bid List** mark each referred **Candidate**: "Mercurius receives a Referral Fee from this Vendor if selected." (L-10) |
| D-031 | 2026-11-28 | No part of a **Referral Fee**, and nothing it pays for, goes to the **Manager**, the **Manager**'s firm, any director, or their families. Mercurius HOA is never free or discounted for a **Manager** on the strength of **Referral Fees**. The **Association** pays for Mercurius HOA; the price is set before a live pilot. (§ 720.3033(3); L-11) |
| D-032 | 2026-11-28 | The **Referral Fee** is a percentage of the signed contract's first-year value, which the **Manager** records at **Selection**. The product owner sets the rate. |
| D-033 | 2026-11-28 | The first release records each **Referral Fee** owed (**Vendor**, **Bid Request**, contract value, rate, amount, and status: owed, invoiced or paid). Mercurius finance invoices and collects outside the app. **Mercurius Staff** see the fees on their own **Referrals** only. |
| D-034 | 2026-11-28 | A **Vendor** must accept the **Referral Terms** before its first **Referral**, and **Mercurius Staff** record the acceptance. A **Vendor** that has not accepted cannot be **Referred**. |
| D-035 | 2026-11-29 | The Wayfinder map ([#3](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/3)) ends at a published first-release spec, produced by `to-spec` without re-interviewing the product owner. No code is written on the map; building is the next effort. |
| D-036 | 2026-11-29 | The destination is one spec for all of D-023, demo path included, because the demo path and the statutory website share **Publish**, **Notice** versioning, the **Owner Area** and **Official Records**. `to-tickets` slices it later. |
| D-037 | 2026-11-29 | Florida counsel review of L-1 to L-11 is a gate before a live **Association**, not before the spec; the spec records it as an open dependency. Reading the unread sections (§ 720.306, § 468.4335, § 617.0832, § 720.309, § 720.3085) is on the map's route. |
| D-038 | 2026-11-29 | The map makes only the technology decisions the spec needs (stack, hosting with L-7 as a constraint, logins, storage of **Official Records**, test seams), through the Mercurius Technology System. A fuller technology rollout is a later effort. |
| D-039 | 2026-11-29 | What the **Bid Comparison** and **Board Packet** contain and how they are laid out is on the map's route. A Mercurius Design System for the **Public Site**, **Owner Area** and **Workspace** is a separate effort that consumes the spec. |
| D-040 | 2026-11-29 | The **Referral Fee** rate and what the **Association** pays are not needed for the spec; how the rate is recorded is. The first release does not bill the **Association** in-app: charging for Mercurius HOA happens outside the app. |
| D-041 | 2026-11-29 | When a Wayfinder ticket resolves, its detail stays in the ticket's resolution comment and its confirmed decisions are also added here, under **Approved**, as D-nnn rows that gist them and link the ticket. |

The session brief's starting direction (direct contracting, referrals by people, a Notices page with protected owner records and a publishing workspace, and **Candidates** from Mercurius, **Incumbents** and e-mailed **Bids**) has now been tested and is captured in D-009, D-013 to D-017, D-020 and D-021.

## Proposed / Open

Nothing is pending from the grilling session of 2026-11-28. The open items it left are now charted on the Wayfinder map ([#3](https://github.com/Jcoley-Mercurius/mercurius-hoa/issues/3)).

| ID | Proposal or question | Status |
| --- | --- | --- |
| OPEN | The **Referral Fee** rate (D-032). | Product owner |
| OPEN | What the **Association** pays for Mercurius HOA (D-031). | Before a live pilot |
| OPEN | Florida counsel review of L-1 to L-11. | Before a live pilot |
