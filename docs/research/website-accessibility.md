# Which accessibility obligations apply to an Association's statutory website?

Research for issue #23 (Wayfinder map #3). It feeds the grilling ticket "What accessibility standard does the first release hold itself to?" (#24). This note gives facts only. It makes no product decision.

- **Retrieved:** every source below was read on **2026-11-30**, from the official publisher named in its row under [Sources](#sources).
- **Sources:** statute text (GovInfo's United States Code, Online Sunshine), the eCFR and Federal Register, ADA.gov and justice.gov, court opinions (court websites, GovInfo, CourtListener) and W3C Recommendations and Understanding documents. Law-firm blogs were used only to find primary sources and are never cited as authority. Anything that could not be checked against a primary source is marked **not verified**.
- **Labels**, as in `docs/legal/florida-720-sources.md`:
  - **Statutory requirement**: the cited statute or regulation says it.
  - **Product choice**: Mercurius HOA would do it because the product owner decides to. No law found requires it. Everything WCAG says is in this group: no statute or rule found makes WCAG binding on a private **Association**.
  - **Interpretation – needs legal review**: our reading where the law is silent or unsettled. Each one is proposed as an L-nn row (L-28 to L-33).
- **Not legal advice.** Every interpretation goes to Florida counsel before a live **Association** (D-026, D-037).

## Short answer

- **No statute or regulation found sets a website accessibility standard for a private Florida homeowners' association.**
  - Chapter 720 asks only that the website be "accessible through the Internet". It says nothing about disability access to the site.
  - Florida's web accessibility statutes (§ 282.601, § 282.603) bind state agencies only.
  - The federal Title II web rule (WCAG 2.1 AA, 28 CFR part 35, subpart H) binds public entities only. A Chapter 720 association is not one, and § 720.301(9) excludes community development districts from the definition of a homeowners' association.
  - DOJ has never issued a Title III web regulation. It withdrew the 2010 rulemaking in 2017, and its 2022 guidance says it "does not have a regulation setting out detailed standards".
- **ADA Title III probably does not reach a purely residential association's website.**
  - Title III covers places of public accommodation. DOJ's Technical Assistance Manual says it does not apply to "strictly residential facilities". Common areas count only if their use "is not limited exclusively to owners, residents, and their guests".
  - In the Eleventh Circuit a website is reached only as an "intangible barrier" to a physical place of public accommodation. The panel opinion holding that websites are not places of public accommodation (*Gil v. Winn-Dixie*) was vacated as moot, so there is no binding circuit rule.
  - The risk rises if an **Association** opens a facility to the public: a pool sold by membership, a clubhouse rented out, or a sales or rental office.
- **The Fair Housing Act is the likelier route.**
  - The FHA bars a refusal of "reasonable accommodations in rules, policies, practices, or services" (42 U.S.C. § 3604(f)(3)(B)). HUD and DOJ say homeowners' and condominium associations must comply.
  - The FHA sets no web standard. What it most plausibly requires is that the **Association** respond to an individual owner's request, for example by supplying a **Notice** or posted document in a form the owner can use.
- **No reported website accessibility suit against a homeowners' association, condominium association or their software was found.** Florida federal courts, chiefly the Southern District, see a steady flow of Title III website suits against businesses with physical locations. Many end in default judgments that order the site made accessible "to the full extent required by Title III" without naming a standard.
- **WCAG is therefore a product choice, not a legal requirement**, for Mercurius HOA. The practical stress points in the first release are:
  - Manager-uploaded PDFs, especially scanned governing documents with no text layer.
  - Two-factor sign-in: WCAG 2.2's 3.3.8 needs the code to be pasteable or autofilled, never only retyped.
  - The **Access Request** form's Turnstile challenge.
  - The app's own PDF output (D-129).

## 1. Federal law

### 1.1 ADA Title III (private entities)

| # | Claim | Label | Source |
| --- | --- | --- | --- |
| F1 | Title III bars discrimination "in the full and equal enjoyment of the goods, services, facilities, privileges, advantages, or accommodations of any place of public accommodation by any person who owns, leases (or leases to), or operates a place of public accommodation." | Statutory requirement | 42 U.S.C. § 12182(a) |
| F2 | A private entity is a public accommodation only if it falls in one of twelve listed categories, such as lodging, food and drink, a "place of public gathering", a "sales or rental establishment", a "service establishment", a "park … or other place of recreation", or a "gymnasium … golf course, or other place of exercise or recreation". None is housing. | Statutory requirement | 42 U.S.C. § 12181(7)(A)–(L) |
| F3 | DOJ's regulation defines a place of public accommodation as "a facility operated by a private entity whose operations affect commerce and fall within at least one of" those categories. "Facility" means real or personal property. "Commercial facilities" exclude facilities "covered or expressly exempted from coverage under the Fair Housing Act". | Statutory requirement (regulation) | 28 CFR 36.104; 42 U.S.C. § 12181(2) |
| F4 | Title III does not apply to "private clubs or establishments exempted from coverage under title II of the Civil Rights Act of 1964". | Statutory requirement | 42 U.S.C. § 12187 |
| F5 | Discrimination includes failing to provide auxiliary aids and services, and failing to make reasonable modifications to policies, unless that would fundamentally alter the service or impose an undue burden. Duties apply "directly, or through contractual, licensing, or other arrangements". | Statutory requirement | 42 U.S.C. § 12182(b)(1)(A), (b)(2)(A)(ii)–(iii) |
| F6 | DOJ's Title III Technical Assistance Manual (III-1.2000) says: "Although title III does not apply to strictly residential facilities, it covers places of public accommodation within residential facilities. Thus, areas within multifamily residential facilities that qualify as places of public accommodation are covered by the ADA if use of the areas is not limited exclusively to owners, residents, and their guests." Its illustrations are a pool that sells memberships to the public (covered), a condominium association party room kept to owners, residents and guests (not covered) and an apartment rental office (covered). The manual is guidance, not regulation. | Interpretation – needs legal review (agency guidance) | ADA.gov, Title III Technical Assistance Manual, III-1.2000 |
| F7 | DOJ's 2008 Title III proposed rule preamble gives a homeowners' association example: a pool "available only to residents and their guests … would be covered by the FHA only", but one also open to "members of the public who buy pool memberships … would qualify as a public accommodation". This is preamble text from a proposed rule. | Interpretation – needs legal review (agency guidance) | 73 FR 34508 (June 17, 2008) |
| F8 | DOJ has no Title III web regulation. It published a web ANPRM in 2010 (75 FR 43460), and "has not published any rulemaking document regarding title III Web accessibility since the 2010 ANPRM". It withdrew that ANPRM on December 26, 2017. The 2026 Title II extension rule says the Title III regulations "are not addressed in this rulemaking". | Statutory requirement (what the rules do and do not contain) | 82 FR 60932 (Dec. 26, 2017); 91 FR 20902, n.13 (Apr. 20, 2026) |
| F9 | DOJ's guidance "Guidance on Web Accessibility and the ADA" (March 18, 2022) is still on ADA.gov, with no withdrawal notice. It says the ADA applies to "all the goods, services, privileges, or activities offered by public accommodations"; that DOJ "does not have a regulation setting out detailed standards"; that WCAG and the Section 508 Standards "provide helpful guidance"; and that businesses "have flexibility in how they comply". It also says guidance documents "have no legally binding effect". | Interpretation – needs legal review (agency guidance) | ADA.gov, Guidance on Web Accessibility and the ADA |

**Reading for an Association** (L-28, proposed). An **Association** whose amenities are kept to owners, residents and guests most likely operates no place of public accommodation, so Title III does not reach its **Public Site** or **Owner Area**. That changes if it opens a facility to the public or runs a sales or rental office: see F6 and F7, and *Dunn* in §3.2.

### 1.2 ADA Title II and the 2024 web rule

| # | Claim | Label | Source |
| --- | --- | --- | --- |
| F10 | Title II covers a "public entity": "any State or local government", "any department, agency, special purpose district, or other instrumentality" of one, and Amtrak and commuter authorities. | Statutory requirement | 42 U.S.C. § 12131(1) |
| F11 | The 2024 rule requires a public entity's web content and mobile apps, "directly or through contractual, licensing, or other arrangements", to meet WCAG 2.1 Level A and AA. WCAG 2.1 is incorporated as the 5 June 2018 Recommendation. | Statutory requirement (regulation) | 28 CFR 35.200(a)–(b); 35.104 ("WCAG 2.1"); 89 FR 31320 (Apr. 24, 2024) |
| F12 | An interim final rule effective **April 20, 2026** moved the compliance dates. Entities of 50,000 or more people must now comply by **April 26, 2027** (was April 24, 2026). Smaller entities and every special district government must comply by **April 26, 2028** (was April 26, 2027). | Statutory requirement (regulation) | 91 FR 20902 (Apr. 20, 2026); 28 CFR 35.200(b) as amended |
| F13 | The rule's exceptions cover archived web content, preexisting "conventional electronic documents" (PDF, word-processor, presentation and spreadsheet files), third-party content, individualized password-protected documents and preexisting social media posts. Conforming alternate versions are allowed only where direct accessibility is not possible "due to technical or legal limitations". | Statutory requirement (regulation) | 28 CFR 35.201, 35.202, 35.104 |
| F14 | A Chapter 720 "homeowners' association" is "a Florida corporation responsible for the operation of a community … The term … does not include a community development district or other similar special taxing district created pursuant to statute." A community development district is "a local unit of special-purpose government". | Statutory requirement | § 720.301(9); § 190.003 |
| F15 | **The 2024 Title II rule does not apply to a Chapter 720 Association.** An Association is a private corporation, not a State or local government or its instrumentality, and Chapter 720 itself excludes the special districts that the rule does cover. | Interpretation – needs legal review (L-32, proposed; strongly supported) | F10, F14 |

The rule remains a useful benchmark: it is the only US regulation that names a web standard and handles PDFs. Using it that way is a product choice for #24.

### 1.3 Fair Housing Act

| # | Claim | Label | Source |
| --- | --- | --- | --- |
| F16 | It is unlawful "to discriminate against any person in the terms, conditions, or privileges of sale or rental of a dwelling, or in the provision of services or facilities in connection with such dwelling, because of a handicap". Discrimination includes "a refusal to make reasonable accommodations in rules, policies, practices, or services, when such accommodations may be necessary to afford such person equal opportunity to use and enjoy a dwelling". | Statutory requirement | 42 U.S.C. § 3604(f)(2), (f)(3)(B) |
| F17 | HUD's regulation repeats the duty and extends it to "a dwelling unit, including public and common use areas". | Statutory requirement (regulation) | 24 CFR 100.204(a) |
| F18 | "Person" includes associations and corporations. | Statutory requirement | 42 U.S.C. § 3602(d); 24 CFR 100.20 |
| F19 | The HUD/DOJ Joint Statement on Reasonable Accommodations (May 17, 2004) says courts have applied the Act to "property owners, housing managers, homeowners and condominium associations". | Interpretation – needs legal review (agency guidance) | HUD/DOJ Joint Statement, Q2 |
| F20 | Neither the FHA nor HUD's regulations, as read, name any website or digital accessibility standard. No HUD or DOJ FHA case about an association's website was found. | Statutory requirement (absence in the text read); case search **not exhaustive** | 42 U.S.C. § 3604; 24 CFR part 100 |
| F21 | Florida's Fair Housing Act has the same reasonable-accommodation duty. | Statutory requirement | § 760.23(8)–(9) |

**Reading** (L-29, proposed). The FHA does not demand a conforming website. It does make the **Association** answer an owner's request for an accommodation in its "services", and posting **Notices** and records arguably is one of them. A blind **Parcel Owner** who asks for an accessible copy of a **Notice** or posted document should get one. Whether a website with no usable path is itself a refusal is unsettled.

### 1.4 Section 504

| # | Claim | Label | Source |
| --- | --- | --- | --- |
| F22 | Section 504 reaches only "any program or activity receiving Federal financial assistance" or run by a federal executive agency. An Association that takes no federal funds is outside it. | Statutory requirement (text); whether a given Association receives funds is a fact to check | 29 U.S.C. § 794(a) |

## 2. Florida law

| # | Claim | Label | Source |
| --- | --- | --- | --- |
| S1 | The association's website "must be accessible through the Internet" and must have a protected area "inaccessible to the general public". | Statutory requirement | § 720.303(4)(b)2 |
| S2 | "Accessible through the Internet" means reachable online. It sets no disability accessibility standard: the same sentence uses "inaccessible" for the access-controlled area. | Interpretation – needs legal review (L-30, proposed) | § 720.303(4)(b)2 |
| S3 | Chapter 720's only disability provisions are physical. A board meeting "must be held at a location that is accessible to a physically handicapped person if requested by a physically handicapped person who has a right to attend". The same rule applies to members' meetings. An owner may build an access ramp for a resident with a disability. Nothing addresses websites, documents or electronic notices. | Statutory requirement | § 720.303(2)(a); § 720.306(1)(a); § 720.304(5); whole of Chapter 720 searched for "accessib", "disabilit" and "handicap" |
| S4 | § 282.601 and § 282.603 require accessible electronic information technology (Section 508 standards) of **state agencies** only. | Statutory requirement | § 282.601; § 282.603 |
| S5 | Part II of Chapter 553 adopts the federal ADA Standards for Accessible Design and the related regulations, 28 CFR parts 35 and 36, "as the law of this state" for the Florida Accessibility Code for **Building Construction**. Its stated purpose concerns "buildings, structures, and facilities". | Statutory requirement | § 553.502; § 553.503 |
| S6 | § 553.5141 lets the owner of a place of public accommodation file a certification of conformity or remediation plan with DBPR, prepared after a qualified expert inspects the "facility". In any Title III action brought in Florida, the court must consider a plan filed before the complaint when deciding good faith and fees. Its definitions are physical ("buildings, structures, sites …") and its experts are building professionals. | Statutory requirement | § 553.5141 |
| S7 | Whether a § 553.5141 filing could cover a website is unclear. The section speaks of an inspected "facility" and does not mention websites. | Interpretation – needs legal review (not raised as an L-row; relevant only if Title III applies) | § 553.5141(1)(c), (2) |
| S8 | The Florida Civil Rights Act's public accommodations list is narrower than the ADA's: lodging, food service, gas stations, places of exhibition or entertainment, and establishments physically inside them. It does not list housing or associations. | Statutory requirement | § 760.02(11); § 760.08 |
| S9 | No Florida statute or rule setting a website accessibility standard for private entities was found. Searched: the 2026 Florida Statutes chapters above, and the Firecrawl government-law index for Florida. Pending or failed bills were not searched exhaustively. | Statutory requirement (absence found); **bill search not verified** | — |

## 3. Case law and enforcement

### 3.1 Eleventh Circuit (binding on Florida's federal courts)

| # | Claim | Label | Source |
| --- | --- | --- | --- |
| C1 | Title III "covers both tangible … and intangible barriers." | Statutory requirement (binding precedent) | *Rendon v. Valleycrest Prods., Ltd.*, 294 F.3d 1279, 1283 (11th Cir. 2002), as quoted in *Watson v. Sea Grill of Coral Gables*, No. 22-cv-20601 (S.D. Fla. Dec. 19, 2022) (R&R) |
| C2 | A panel held that "public accommodations are limited to actual, physical places", and that a website with limited use was not an "intangible barrier" to Winn-Dixie's stores (April 7, 2021). | — (no longer law) | *Gil v. Winn-Dixie Stores, Inc.*, 993 F.3d 1266 (11th Cir. 2021) |
| C3 | On December 28, 2021 the panel granted rehearing, held the appeal moot, and "vacate[d] our opinion and the underlying judgment". There is no binding Eleventh Circuit holding on whether a website is a place of public accommodation. | Statutory requirement (binding procedural fact) | *Gil v. Winn-Dixie Stores, Inc.*, 21 F.4th 775 (11th Cir. 2021) (order) |
| C4 | In an unpublished opinion the court said goods and services of a public accommodation "cannot discriminate against people on the basis of a disability, even if those goods and services are intangible". Read from district court quotations; the opinion itself was not read. | Interpretation – needs legal review (non-binding) | *Haynes v. Dunkin' Donuts LLC*, 741 F. App'x 752, 754 (11th Cir. 2018), as quoted in *Watson v. Sea Grill* (above) |

### 3.2 Florida federal district courts

| # | Claim | Label | Source |
| --- | --- | --- | --- |
| C5 | Southern District courts apply a nexus test: "if a website operates as an intangible barrier to a physical place of public accommodation, a plaintiff can state a claim under Title III", and "the nexus … must concern 'an inability to use a website that impedes access to enjoy a physical location.'" | Interpretation – needs legal review (persuasive district authority) | *Watson v. Sea Grill of Coral Gables*, No. 22-cv-20601 (S.D. Fla. Dec. 19, 2022), quoting *Ariza v. Broward Design Ctr.* (S.D. Fla. 2022) and *Gomez v. Dadeland Dodge* (S.D. Fla. 2020) |
| C6 | One court said "The Eleventh Circuit has not decided whether a website is a place of public accommodation" and adopted *Gil*'s reasoning as persuasive: the website is not itself a public accommodation, but can violate Title III by restricting access to the physical store. | Interpretation – needs legal review | *Ariza v. South Moon Sales, Inc.*, No. 21-cv-23604 (S.D. Fla. Sept. 7, 2022) (amended R&R) |
| C7 | Default judgments are common. One April 2025 order awarded $5,511.50 in fees and costs and ordered the defendant to make its website "accessible to and useable by individuals with disabilities to the full extent required by Title III", with no technical standard named. The elements quoted come from Middle District decisions (*Price v. City of Ocala*, 2019; *Bell v. FTMC*, 2018). | Interpretation – needs legal review | *Watson v. Precise Medical Spa, Corp.*, No. 24-cv-24868 (S.D. Fla. Apr. 3, 2025) |
| C8 | Residential housing is not a public accommodation; in a mixed-use building only the part open to the public is. A Middle District case said condominium units "will not be viewed as a 'public accommodation' unless akin to a hotel". | Interpretation – needs legal review | *Philippeaux v. Miami Apartments Investors, LLC*, No. 23-cv-21275 (S.D. Fla. June 20, 2023), quoting *Champlin v. Sovereign Residential Servs.*, 2008 WL 2646627, at *4 (M.D. Fla. June 26, 2008) (*Champlin* itself not read) |
| C9 | Closest association case found (S.D. Ala., also in the Eleventh Circuit). A condominium complex rented units to vacationers through a rental agent. The court dismissed every ADA count against the owners' association, including the claim that guests could not reserve accessible rooms (28 CFR 36.302(e)). The plaintiff had not tied the association to the units or the reservation system, and had made no allegation about the on-site rental office. The rental agent was also dismissed on Count 5 for lack of control. | Interpretation – needs legal review | *Dunn v. Phoenix West II, LLC*, No. 15-00258-KD-N (S.D. Ala. Feb. 23, 2016) (order on R&R) |
| C10 | No Northern District of Florida website decision was read. | — | — |

### 3.3 Enforcement against associations or their software

- **No reported website accessibility suit against a homeowners' or condominium association, or against association-management software, was found.** Searched: CourtListener and GovInfo opinions via the Firecrawl government-law index, DOJ press releases on justice.gov, and HUD and DOJ FHA guidance. The search is **not exhaustive**. Unreported demand letters and settlements would not appear in it. (Interpretation – needs legal review)
- DOJ FHA settlements involving condominiums found in the search concern physical design and construction, sometimes binding the association to allow retrofits. None concerns a website. (Interpretation – needs legal review)
- A 2019 Florida law-firm blog reports "a wave of demands" to Florida condos and HOAs alleging FHA website violations. This is **not verified**: no primary source was found.
- Filing-volume figures in law-firm blogs (Florida among the top states for website suits) are **not verified**. No court statistics were read.

## 4. Mercurius as the software provider

| # | Claim | Label | Source |
| --- | --- | --- | --- |
| M1 | Title III liability attaches to "any person who owns, leases (or leases to), or operates a place of public accommodation." | Statutory requirement | 42 U.S.C. § 12182(a) |
| M2 | A covered entity cannot avoid its duty by contracting: discrimination "directly, or through contractual, licensing, or other arrangements" is prohibited. The Title II rule likewise covers content provided "through contractual, licensing, or other arrangements". | Statutory requirement | 42 U.S.C. § 12182(b)(1)(A); 28 CFR 35.200(a) |
| M3 | Mercurius owns and operates no place of public accommodation for an **Association**, so Title III probably imposes no duty on Mercurius directly. If an **Association** were covered, its exposure would come back to Mercurius by contract: warranties, indemnities, and the cost of fixing the product. FHA exposure is less clear, because § 3604(f)(2) reaches "any person" who discriminates in "the provision of services … in connection with" a dwelling. *Dunn* (C9) dismissed a rental agent that did not control the rooms. | Interpretation – needs legal review (L-31, proposed) | M1, M2, F16, C9 |
| M4 | Mercurius's own staff use the **Staff Console**, and the **Managers** using the **Workspace** are customers' agents. Title I of the ADA covers employers' duties to their own employees and was not researched here. | Not researched | — |

## 5. What WCAG 2.1 AA and 2.2 AA would ask of the first release

Every row in this section is a **product choice**: no statute or regulation found binds an **Association** to WCAG (sections 1 to 2). The success criterion (SC) text is from the W3C Recommendations read on 2026-11-30.

### 5.1 The two versions

- **WCAG 2.1** is a W3C Recommendation, originally 5 June 2018; the version on w3.org is dated 6 May 2025. Over WCAG 2.0 it adds 12 SCs at Level A and AA: 2.1.4, 2.5.1–2.5.4, 1.3.4, 1.3.5, 1.4.10–1.4.13 and 4.1.3. The DOJ Title II rule incorporates the 2018 version (F11).
- **WCAG 2.2** is a W3C Recommendation dated 12 December 2024. Its new SCs at A and AA are:
  - 2.4.11 Focus Not Obscured (Minimum), AA
  - 2.5.7 Dragging Movements, AA
  - 2.5.8 Target Size (Minimum), AA
  - 3.2.6 Consistent Help, A
  - 3.3.7 Redundant Entry, A
  - 3.3.8 Accessible Authentication (Minimum), AA

  It also adds three AAA criteria (2.4.12, 2.4.13, 3.3.9) and removes 4.1.1 Parsing as "Obsolete and removed". For the A and AA levels, 2.2 is 2.1 plus six SCs, minus 4.1.1.
- **Conformance requirement 5.2.3, "Complete processes":** when a page is part of a process, "all web pages in the process conform". Sign-in with two-factor, the **Access Request** form and the **Board Packet** link are processes.

### 5.2 By first-release surface

| Surface | First-release decision | What WCAG A/AA would ask (key SCs) | Version difference |
| --- | --- | --- | --- |
| **Notices Page** and each **Notice** (HTML) | D-014 public; D-066 fixed homepage template with conspicuous Notices link; D-081 versions, "Corrected" and withdrawn marks | 1.3.1 Info and Relationships (headings, lists for **Agenda Items**, tables); 1.4.3 Contrast; 1.4.4 Resize Text; 1.4.10 Reflow (320 CSS px wide, no two-way scrolling); 1.4.11 Non-text Contrast; 1.4.12 Text Spacing; 2.1.1 Keyboard; 2.4.1 Bypass Blocks; 2.4.2 Page Titled; 2.4.4 Link Purpose (links to **Owner Area** documents behind login); 2.4.6 Headings and Labels; 2.4.7 Focus Visible; 3.1.1 Language of Page; 4.1.2 Name, Role, Value; 4.1.3 Status Messages. "Emergency meeting", "Corrected <date>" and "Withdrawn" must be conveyed in text, not by colour alone (1.4.1). | 2.2 adds 2.4.11 (sticky header must not hide focus), 2.5.8 (24 by 24 CSS px targets) and 3.2.6 (a repeated help or contact link stays in the same place; the homepage shows the **Management Firm** contact) |
| **Posted PDFs** (D-100: posted copies must be PDF; D-141–D-143 bring existing documents across) | **Manager** uploads; app never edits (D-088) | WCAG applies to PDFs as web content. A scanned PDF is an image of text and fails 1.1.1 and 1.4.5 Images of Text unless OCR'd (technique PDF7). A conforming PDF needs tags and reading order (PDF3, PDF9 headings, PDF6 tables, PDF21 lists), alt text (PDF1), a document title shown in the title bar (PDF18), document language (PDF16), and bookmarks for long documents (PDF2). Recorded governing documents are often old scans. | No PDF-specific difference |
| **App-generated PDFs** (D-129: headless Chromium for **Board Packets** and printable **Notices**; `pdf-lib` for the **Bid** appendix) | — | Same PDF techniques. Puppeteer's `page.pdf()` option `tagged`, "Generate tagged (accessible) PDF", is marked *Experimental* and defaults to `true`; `outline` (bookmarks) defaults to `false` (Puppeteer 25.19.0 docs). Whether `pdf-lib` keeps the tag structure of merged pages is **not verified**. Vendor **Bid** files are third-party content: the Title II rule exempts such content (35.201(c)), but WCAG has no such exemption. | — |
| **Board Packet** share link (D-055, D-127: one frozen version, read-only, expires 7 days after the meeting, downloadable) | Directors only; not **Published** | 2.2.1 Timing Adjustable does not apply to a time limit "longer than 20 hours" (its 20 Hour Exception), so a 7-day expiry passes. The viewer, and any PDF it serves, must meet the rows above. An open count with no identity raises no WCAG issue. | 2.2 adds 2.5.8 and 2.4.11 to the viewer controls |
| **Sign-in with two-factor** (D-126: Better Auth; TOTP required for **Managers** and **Mercurius Staff**, optional for **Parcel Owners**; rate-limited) | — | 1.3.5 Identify Input Purpose (autocomplete on e-mail and password fields); 3.3.1 Error Identification and 3.3.2 Labels; 2.2.1 (a TOTP code's 30-second life is a time limit with no exception that clearly fits; see #24). | **2.2 adds 3.3.8 Accessible Authentication (Minimum):** a "cognitive function test (such as remembering a password …)" is allowed only with an Alternative, a Mechanism, Object Recognition or Personal Content. The Understanding document says "A service that requires manual transcription of a verification code is not compliant" and "it must be possible for a user to at least paste the code". Password managers must not be blocked. Failure F109 covers blocking re-entry in the same format; splitting a TOTP into one-digit boxes that defeat paste is shown as a failure. 3.3.7 Redundant Entry also applies within the process. |
| **Access Request** form (D-057; Turnstile per D-126) | Public | 1.3.5, 3.3.1–3.3.3, 4.1.2. A CAPTCHA needs a text alternative describing its purpose and "alternative forms of CAPTCHA using output modes for different types of sensory perception" (1.1.1). | Under 2.2 a CAPTCHA in an authentication step needs a non-cognitive path (3.3.8). The **Access Request** is not itself authentication, so 3.3.8 may not apply; that is a reading of WCAG, not law. |
| **Owner Area** document list (D-085, D-095, D-100) | Behind login | As for the **Notices Page**, plus 2.4.4 (each download link names its document and format), and 3.2.3 and 3.2.4 Consistent Navigation and Identification across sections | 2.5.8, 2.4.11 |
| **Workspace** and **Staff Console** | Used by **Managers** and **Mercurius Staff** | Same SCs if the product owner chooses to cover them. | Drag-and-drop sorting of the **Unsorted** tray (D-141), if built that way, falls under 2.5.7 Dragging Movements: a single-pointer alternative is needed. |

### 5.3 Testing tools already chosen

- D-117 and D-132 choose Playwright with axe. Automated rules catch only part of WCAG. Questions such as reading order, meaningful alt text and PDF tags need manual review. This is general knowledge about automated testing and was **not verified** against a primary source here.

## 6. Proposed interpretations (added to `docs/legal/florida-720-sources.md`)

Numbering continues from L-27, recorded on the `docs/owner-area-documents` branch, so these start at L-28.

| # | Question | Working reading |
| --- | --- | --- |
| L-28 | Is an **Association**'s statutory website covered by ADA Title III? | Probably not while the **Association**'s facilities are limited to owners, residents and guests. Coverage becomes arguable if it opens a facility to the public or runs a sales or rental office, and the website is tied to that place. |
| L-29 | Does the FHA reasonable-accommodation duty reach the **Public Site**, **Owner Area** and posted documents? | Probably yes for individual requests: an owner with a disability who asks for a **Notice** or document in a usable form should get one. The FHA sets no web standard. |
| L-30 | Does "must be accessible through the Internet" in § 720.303(4)(b)2 set a disability accessibility standard? | No. It means reachable online. Chapter 720's only disability rules are physical. |
| L-31 | Does Mercurius, as software provider, carry ADA or FHA duties of its own for an **Association**'s website? | Probably not under Title III, because Mercurius operates no place of public accommodation. Exposure would come through contract, and possibly through the FHA's "any person". |
| L-32 | Does the 2024 Title II web rule (WCAG 2.1 AA) apply to a Chapter 720 **Association**? | No. The rule binds public entities only, and § 720.301(9) excludes the special districts the rule does cover. |
| L-33 | Does any accessibility duty attach to the **Board Packet** and its share link, which go to directors only? | No statute found. A duty could arise only on request, through the FHA (a director who is a **Parcel Owner**) or the governing documents. Unresolved. |

## 7. Open questions handed to #24 (product choices)

1. **Which standard and version?** Options include WCAG 2.1 AA (the DOJ Title II benchmark), WCAG 2.2 AA (current W3C Recommendation), or 2.1 AA now with 2.2's 3.3.8 for sign-in.
2. **Which surfaces does it cover?** The **Public Site** and **Owner Area** only, or also the **Workspace**, **Staff Console**, **Board Packet** viewer and app-generated PDFs?
3. **Manager-uploaded PDFs** (D-100, D-141–D-143). Options:
   - accept any PDF;
   - warn when a PDF has no text layer or no tags;
   - block **Publish** of image-only PDFs;
   - accept them but show "accessible copy available on request".

   Scanned governing documents are the common case.
4. **App-generated PDFs** (D-129). Should the app require Chromium's tagged output with a document outline, title and language, and test them? How should the vendor **Bid** appendix, which is third-party content, be handled?
5. **Alternative-format requests** (L-29). Should the **Public Site** and **Owner Area** carry an accessibility statement and a "request another format" contact? The homepage is a fixed template (D-066), so adding one changes it. Who fulfils requests (the **Manager**), and is the request kept as a record?
6. **Two-factor sign-in** (D-126). One pasteable code field with `autocomplete="one-time-code"` and password-manager support is the minimum under 3.3.8's Mechanism. Should a non-transcription factor (such as passkeys) also be offered?
7. **TOTP timing.** Accept the 30-second window under 2.2.1, or accept adjacent windows to give more time?
8. **Turnstile** on the **Access Request** form (D-126). What is the fallback if a challenge appears and cannot be completed? A phone or e-mail route to the **Manager**?
9. **Testing.** Is axe in Playwright (D-132) enough, or does the first release add a manual screen-reader pass and a PDF checker before launch?
10. **Claims.** Does Mercurius publish a conformance claim or accessibility statement, and does it promise anything about accessibility in its contract with an **Association** (L-31)?

## Sources

All retrieved 2026-11-30.

**Federal statutes (GovInfo, United States Code, 2024 edition)**

- 42 U.S.C. § 12131 — https://www.govinfo.gov/link/uscode/42/12131?link-type=html
- 42 U.S.C. § 12181 — https://www.govinfo.gov/link/uscode/42/12181?link-type=html
- 42 U.S.C. § 12182 — https://www.govinfo.gov/link/uscode/42/12182?link-type=html
- 42 U.S.C. § 12187 — https://www.govinfo.gov/link/uscode/42/12187?link-type=html
- 42 U.S.C. § 3602 — https://www.govinfo.gov/link/uscode/42/3602?link-type=html
- 42 U.S.C. § 3604 — https://www.govinfo.gov/link/uscode/42/3604?link-type=html
- 29 U.S.C. § 794 — https://www.govinfo.gov/link/uscode/29/794?link-type=html

**Federal regulations and Federal Register (eCFR API; Federal Register)**

- 28 CFR 35.104, 35.200–35.204 — https://www.ecfr.gov/current/title-28/chapter-I/part-35/subpart-H (35.200 last amended 2026-04-20)
- 28 CFR 36.104 — https://www.ecfr.gov/current/title-28/chapter-I/part-36/subpart-A/section-36.104
- 24 CFR 100.20, 100.65, 100.204 — https://www.ecfr.gov/current/title-24/subtitle-B/chapter-I/subchapter-A/part-100
- 89 FR 31320 (Apr. 24, 2024), Title II web rule — https://www.federalregister.gov/documents/2024/04/24/2024-07758/nondiscrimination-on-the-basis-of-disability-accessibility-of-web-information-and-services-of-state
- 91 FR 20902 (Apr. 20, 2026), extension of compliance dates (interim final rule) — https://www.federalregister.gov/documents/2026/04/20/2026-07663/extension-of-compliance-dates-for-nondiscrimination-on-the-basis-of-disability-accessibility-of-web
- 82 FR 60932 (Dec. 26, 2017), withdrawal of ANPRMs — https://www.federalregister.gov/documents/2017/12/26/2017-27510/nondiscrimination-on-the-basis-of-disability-notice-of-withdrawal-of-four-previously-announced
- 73 FR 34508 (June 17, 2008), Title III NPRM — https://www.federalregister.gov/documents/2008/06/17/E8-12623/nondiscrimination-on-the-basis-of-disability-by-public-accommodations-and-in-commercial-facilities

**Agency guidance**

- DOJ, Guidance on Web Accessibility and the ADA (Mar. 18, 2022) — https://www.ada.gov/resources/web-guidance/
- DOJ, ADA Title III Technical Assistance Manual — https://www.ada.gov/resources/title-iii-manual/
- HUD/DOJ, Joint Statement on Reasonable Accommodations under the Fair Housing Act (May 17, 2004) — https://www.justice.gov/sites/default/files/crt/legacy/2010/12/14/joint_statement_ra.pdf

**Florida statutes (Online Sunshine, The 2026 Florida Statutes)**

- § 720.301 — https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0700-0799/0720/Sections/0720.301.html
- Chapter 720 (whole) — https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0700-0799/0720/0720.html
- § 190.003 — https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0100-0199/0190/Sections/0190.003.html
- § 282.601 — https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0200-0299/0282/Sections/0282.601.html
- § 282.603 — https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0200-0299/0282/Sections/0282.603.html
- § 553.502 — https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0500-0599/0553/Sections/0553.502.html
- § 553.503 — https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0500-0599/0553/Sections/0553.503.html
- § 553.5141 — https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0500-0599/0553/Sections/0553.5141.html
- § 760.02 — https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0700-0799/0760/Sections/0760.02.html
- § 760.08 — https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0700-0799/0760/Sections/0760.08.html
- § 760.23 — https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0700-0799/0760/Sections/0760.23.html

**Court opinions**

- *Gil v. Winn-Dixie Stores, Inc.*, No. 17-13467 (11th Cir. Apr. 7, 2021) — https://media.ca11.uscourts.gov/opinions/pub/files/201713467.pdf
- *Gil v. Winn-Dixie Stores, Inc.*, No. 17-13467-CC (11th Cir. Dec. 28, 2021) (order vacating) — https://media.ca11.uscourts.gov/opinions/pub/files/201713467.ord.pdf
- *Ariza v. South Moon Sales, Inc.*, No. 1:21-cv-23604 (S.D. Fla. Sept. 7, 2022) — https://www.govinfo.gov/content/pkg/USCOURTS-flsd-1_21-cv-23604/pdf/USCOURTS-flsd-1_21-cv-23604-0.pdf
- *Watson v. Sea Grill of Coral Gables, LLC*, No. 1:22-cv-20601 (S.D. Fla. Dec. 19, 2022) — https://www.govinfo.gov/content/pkg/USCOURTS-flsd-1_22-cv-20601/pdf/USCOURTS-flsd-1_22-cv-20601-0.pdf
- *Watson v. Precise Medical Spa, Corp.*, No. 1:24-cv-24868 (S.D. Fla. Apr. 3, 2025) — https://www.govinfo.gov/content/pkg/USCOURTS-flsd-1_24-cv-24868/pdf/USCOURTS-flsd-1_24-cv-24868-0.pdf
- *Philippeaux v. Miami Apartments Investors, LLC*, No. 1:23-cv-21275 (S.D. Fla. June 20, 2023) — https://www.govinfo.gov/content/pkg/USCOURTS-flsd-1_23-cv-21275/pdf/USCOURTS-flsd-1_23-cv-21275-0.pdf
- *Dunn v. Phoenix West II, LLC*, No. 1:15-cv-00258 (S.D. Ala. Feb. 23, 2016) — https://www.govinfo.gov/content/pkg/USCOURTS-alsd-1_15-cv-00258/pdf/USCOURTS-alsd-1_15-cv-00258-2.pdf

**Standards (W3C)**

- WCAG 2.2, W3C Recommendation 12 December 2024 — https://www.w3.org/TR/WCAG22/
- WCAG 2.1, W3C Recommendation (dated 6 May 2025 on w3.org; 5 June 2018 version incorporated by DOJ) — https://www.w3.org/TR/WCAG21/ ; https://www.w3.org/TR/2018/REC-WCAG21-20180605/
- Understanding SC 3.3.8 Accessible Authentication (Minimum) — https://www.w3.org/WAI/WCAG22/Understanding/accessible-authentication-minimum.html
- Understanding SC 1.4.5 Images of Text — https://www.w3.org/WAI/WCAG22/Understanding/images-of-text.html
- Techniques for WCAG 2.2, PDF Techniques (updated 11 May 2026) — https://www.w3.org/WAI/WCAG22/Techniques/

**Tools**

- Puppeteer `PDFOptions` (v25.19.0) — https://pptr.dev/api/puppeteer.pdfoptions

**Secondary (used only to find primary sources; not cited as authority)**

- Florida condo/HOA law blog, 2019 post on ADA website accessibility (pointed to *Dunn*) — https://www.floridacondohoalawblog.com/2019/09/26/americans-with-disabilities-act-ada-accessibility-for-websites/
- Arias Bosinger Lacquaniti, 2019 post on association websites and ADA/FHA (demand-letter claim, **not verified**) — https://ablawfl.com/is-your-associations-website-exposing-your-community-to-liability-for-ada-or-fha-violations/
