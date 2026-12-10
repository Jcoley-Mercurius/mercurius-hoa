---
status: accepted
---

# Host outside Florida until counsel rules on L-7

§ 720.303(5)(a) says an association's official records "must be maintained within this state for at least 7 years". Whether that rules out servers outside Florida is L-7 in `docs/legal/florida-720-sources.md`, and it is unresolved.

We run the first release on Supabase (`us-east-1`) and Vercel (`iad1`) anyway, in accounts separate from Mercurius Marketplace's. (Amended by D-225: the Vercel project sits in the existing "Mercurius' projects" team, beside but never connected to Marketplace's projects.) Counsel's answer is a gate before the first live Association. Until then the system holds only the fictional demo Association, so no real Official Records sit out of state.

We chose this because no public cloud offers app hosting, a managed database and object storage together in Florida. The in-state route means running our own server, Postgres, backups and TLS. Florida association vendors examined host out of state too, and the statute's other limits concern owner access, which "this subsection may be complied with" by Internet access.

To keep the decision reversible, the app uses no Supabase-specific features: plain Postgres with roles and row-level security, Better Auth, and files behind a swappable module. Moving to Florida is then a data copy, not a rewrite.

## Considered options

- **Florida from day one: Akamai `us-mia`.** One Linode running Caddy, Next.js, self-run Postgres, ClamAV and Chromium; Linode Backups plus a nightly dump to Hivelocity Tampa; files in Postgres; no CDN. About $37–42 a month. Self-run Postgres is used because the Akamai/Aiven managed database's backup location is undocumented. Rejected for now on operations burden. This is the specified fallback if counsel requires in-state storage.
- **Projects inside Marketplace's Supabase organisation and Vercel team.** About $10 a month instead of about $45. Rejected: anyone with dashboard access sees every Bid, so ADR-0001 would depend on the discretion of Referral staff.
- **Self-hosted Supabase in Miami.** Rejected: about a dozen services to operate, and its auth and storage don't fit the separate staff logins or the no-delete rules.

## Consequences

- Before the first live Association: counsel's L-7 answer; if it requires in-state storage, the move to the Florida fallback; a timed restore drill; and a ClamAV scanning service.
- Anything Supabase-specific (Supabase Auth, the Data API, Edge Functions, storage access rules as the authorization boundary) would make the fallback a rewrite. Adding one needs this ADR revisited.
