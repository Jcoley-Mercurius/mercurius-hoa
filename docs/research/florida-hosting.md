# Which hosting and storage providers can keep Official Records in Florida?

Research for issue #6 (Wayfinder map #3; blocks the technology ticket #14). This is facts only, with no recommendation.

- **Retrieved:** every fact below was read from the cited page on **2026-11-29** unless a different date is given.
- **Sources:** providers' own region lists, product docs, public APIs and status pages. Secondary sources are marked **unverified**.
- **Legal status:** § 720.303(5)(a) says official records "must be maintained within this state for at least 7 years" (*statutory requirement*, read on the 2026 Florida Statutes page on Online Sunshine). Whether keeping them on servers outside Florida breaches that is **L-7** in `docs/legal/florida-720-sources.md`. It remains an *interpretation needing legal review*, and nothing here resolves it. D-026 makes it a constraint the technology decision must address.

## Short answer

- **No hyperscaler has a full cloud region in Florida.** That covers AWS, Google Cloud, Azure, Oracle and DigitalOcean. Managed relational databases and object storage from these providers therefore cannot be placed in Florida.
- **The only Florida cloud footprints found are partial:**
  - **AWS:** two Miami Local Zones. They offer EC2 and EBS only, with no RDS and no S3.
  - **Akamai (Linode):** a Miami region with compute, block storage, backups and Managed Databases. Its Miami object storage is a legacy endpoint with restricted access.
  - **Vultr:** a Miami location with compute and Managed PostgreSQL/MySQL, but no object storage.
  - **Colocation and Florida-based hosts:** Equinix, Flexential, Hivelocity and Atlantic.Net have Florida facilities.
- **No single public-cloud provider found offers app hosting, a managed relational database and generally available object storage all inside Florida.**
- **Backups and replicas often leave the zone by default.** AWS Miami EBS snapshots go to N. Virginia. Vultr says only that its database backups are "off-site". Akamai's database backup location is undocumented.
- **CDN caches can be confined to Florida only by Cloudflare.** Its Regional Services has a "US State of Florida" region, sold as an Enterprise add-on. No other CDN examined offers a state-level setting.
- **No Florida association-website or records vendor found publicly claims in-state storage.** The one Florida-specific platform that names its hosting runs on Vercel and Supabase, and neither has a Florida region.

## 1. Where each provider can run in Florida

"FL" means physically in Florida according to the provider's own documentation.

| Provider | App hosting in FL | Managed relational DB in FL | Object storage in FL |
| --- | --- | --- | --- |
| AWS (Regions) | No | No | No |
| AWS Local Zones (Miami) | Yes: EC2, EBS, ECS, EKS, ALB | No (RDS only in the Los Angeles LZ) | No (S3 not offered in Miami LZ) |
| AWS Outposts (customer-sited) | Yes, if racked in a FL facility | RDS on Outposts | S3 on Outposts |
| Google Cloud | No | No | No |
| Azure | No FL region; Extended Zones list not public | No | No |
| Oracle Cloud (commercial) | No | No | No |
| DigitalOcean | No | No | No |
| Vercel | No | n/a (marketplace) | No (Blob regions: none in FL) |
| Cloudflare | Compute and cache can be pinned to FL with Regional Services (Enterprise) | D1: no state-level control | R2: no state-level control |
| Akamai / Linode `us-mia` | Yes | Yes (MySQL, PostgreSQL) | Legacy endpoint, access "limited" |
| Vultr `mia` | Yes (cloud compute, bare metal, Kubernetes) | Yes (PostgreSQL, MySQL) | No |
| Fly.io, Tigris | No | No | No |
| Supabase, Neon, Render | No | No | No |
| Hivelocity (Tampa, Miami) | Bare metal, colo; VPS at TPA2 | Not offered | Offered; location not stated |
| Atlantic.Net (Orlando) | Data centre in Orlando; per-site services not stated | Not stated | Not stated |
| Equinix, Flexential (colocation) | Space and power only (you bring hardware) | You run it | You run it |

### AWS

- **Regions.** AWS has no region in Florida. Its US Local Zones all hang off `us-east-1` (N. Virginia) or `us-west-2` (Oregon). [AWS Local Zones: available Local Zones]
- **Miami Local Zones.** There are two, both with geography "Florida, United States of America" and parent region `us-east-1`. [AWS Local Zones: available Local Zones]
  - `us-east-1-mia-1a` (zone ID `use1-mia1-az1`) is marked "Contact Support to request access".
  - `us-east-1-mia-2a` (zone ID `use1-mia2-az1`).
- **Services in Miami.** The features page gives a service row only for `us-east-1-mia-2a`. [AWS Local Zones features]
  - Listed: EC2 (C6i, M6i, R6i, C6gn), EBS (gp3, gp2, io1, st1, sc1), Shield Standard, ALB, ECS, EKS, VPC, Direct Connect, EMR, Transform MGN, Route 53 Geoproximity Routing and DRS.
  - Not listed: RDS, S3 (any storage class), ElastiCache, FSx, NAT Gateway and EBS Local Snapshots.
- **No RDS in Miami.** The RDS User Guide says: "Currently, the only AWS Local Zone where Amazon RDS is available is Los Angeles in the US West (Oregon) Region." A managed relational database in Miami would have to be self-run on EC2. [RDS: Regions, Availability Zones, and Local Zones]
- **Control plane.** A Local Zone's "Parent Zone ID" is "the parent AWS zone that handles some of the Local Zone control plane operations, such as API calls." Here the parent is N. Virginia. [AWS Local Zones: available Local Zones]
- **AWS Outposts.**
  - **What it is.** AWS-owned racks installed at a site the customer chooses, which could be a Florida colocation facility.
  - **Term.** Rack pricing is "for a three-year term", with All Upfront, Partial Upfront or No Upfront payment. List prices were not shown in the page text retrieved. [Outposts rack pricing]
  - **Residency.** The features page says S3 on Outposts helps "meet local data residency requirements". It makes no such statement for RDS on Outposts. It also says data is "encrypted in transit between Outposts racks and the AWS Region, through the service link", so an Outpost keeps a link to its parent region. [Outposts rack features]
  - **RDS backups.** For RDS on Outposts, the CLI `--backup-target` can be `outposts` (keep backups on the Outpost) or the Region. Local backups need S3 on Outposts and are "not supported for Multi-AZ deployments or read replicas". These are search-result excerpts of AWS docs, not read in full, so the full page should be confirmed. [RDS on Outposts docs, via search]

### Google Cloud

- **No Florida region.** The nine US regions are: [Compute Engine regions and zones]
  - `us-central1` Council Bluffs, Iowa
  - `us-east1` Moncks Corner, South Carolina
  - `us-east4` Ashburn, Virginia
  - `us-east5` Columbus, Ohio
  - `us-south1` Dallas, Texas
  - `us-west1` The Dalles, Oregon
  - `us-west2` Los Angeles
  - `us-west3` Salt Lake City
  - `us-west4` Las Vegas
- **Cloud CDN.** Listed among Google's "globally available products", with "no dependence on location". [Google Cloud locations, last updated 2026-03-27]

### Microsoft Azure

- **No Florida region.** The US regions are in Iowa, Virginia (East US and East US 2), Illinois, Texas, Wyoming, California, Washington and Phoenix. [List of Azure regions, page updated 2026-11-22]
- **Extended Zones.** These are "small-footprint extensions of Azure" for "low latency and data residency workloads". [Azure Extended Zones overview, updated 2026-11-25]
  - **Locations.** Microsoft does not publish a list. "A comprehensive list of extended zones appears in the process" of requesting access through the CLI. The docs give Los Angeles as the example. No Florida Extended Zone could be confirmed. [Extended Zones FAQ; Request access]
  - **Services.** VMs, AKS, managed disks and premium blobs/files are available. Azure SQL Managed Instance is available only as an Arc-enabled preview.
  - **Planes.** "The control plane for these services remains in the region. The data plane is deployed at the Azure Extended Zones site." Site Recovery runs "extended zone to parent region".
  - **Data location.** The FAQ says: "Customer data is stored and processed in the extended zone location."

### Oracle Cloud Infrastructure

- **No Florida region.** The US commercial regions are Ashburn VA, Chicago IL, Phoenix AZ and San Jose CA. The government realms are documented separately and were not checked. [OCI Regions and Availability Domains]

### DigitalOcean

- **No Florida datacentre.** The US datacentres are NYC1–3, SFO2–3, ATL1 (Atlanta), RIC1 (Richmond), MKC1 (Kansas City) and MEM1 (Memphis). Managed Databases and Spaces (object storage) are offered only in those regions. [DigitalOcean regional availability]

### Vercel

- **Compute regions.** There are 19, and none is in Florida. The US ones are `iad1` (Washington, D.C.), `cle1` (Cleveland), `sfo1` (San Francisco) and `pdx1` (Portland). Functions default to `iad1`. [Vercel: Global network and regions, updated 2026-08-11]
- **CDN.** "126 PoPs in 94 cities". PoPs do TCP termination and DDoS defence, while "The Vercel region the request is routed to handles TLS encryption and decryption". TLS is therefore decrypted in a non-Florida region.
- **Failover.** In an outage, traffic "is automatically rerouted to the next closest region". The default `iad1` failover order runs to `cle1`, then `yul1` (Montréal), and so on.
- **Vercel Blob.** [Vercel Blob docs, updated 2026-08-26]
  - Each store lives in one of the same 19 regions, chosen at creation, and the region cannot be changed later.
  - Vercel's CDN "caches all blobs (private and public) for up to 1 month by default".
  - Blob runs on Amazon S3.

### Cloudflare

- **R2 (object storage).** [R2 data location]
  - Jurisdictions: `eu`, `fedramp`, `us`.
  - Location hints: `wnam`, `enam`, `weur`, `eeur`, `apac`, `oc`. "Location Hints are a best effort and not a guarantee."
  - There is no state-level option.
- **D1 (SQL database).** [D1 data location]
  - Same jurisdictions (`eu`, `fedramp`, `us`) and hints.
  - D1 "automatically creates a read replica in every available region". With a jurisdiction set, replicas stay "within the jurisdiction".
  - There is no state-level option.
- **Regional Services (Data Localization Suite).**
  - **Florida region.** The region list includes **"US State of Florida"**: "Cloudflare will only use data centers that are physically located within the US State of Florida". California and Texas are also listed. The Florida row shows Regional Services supported, but Geo Key Manager and Customer Metadata Boundary unsupported. [Data Localization: region support]
  - **What it confines.** "TLS termination … only occurs inside the configured region". Running Workers and "Storing and retrieving content from Cache" also happen in-region. [Regional Services]
  - **What it does not confine.** It still "accepts traffic at any Cloudflare data center worldwide", where L3/L4 DDoS mitigation runs on still-encrypted traffic.
  - **Entitlement.** It is "an Enterprise add-on", although the region-support page says regions "are available to all accounts, though some may require specific entitlements".
  - **Pricing.** Not published.
  - **Storage.** Neither page says Regional Services confines R2 or D1 *storage* to Florida.

### Akamai Cloud (Linode), Miami `us-mia`

- **Capabilities.** The public regions API (`GET https://api.linode.com/v4/regions`, queried 2026-11-29) lists `us-mia` "Miami, FL", status `ok`, with: Linodes, Block Storage, Block Storage Encryption, Disk Encryption, **Backups**, NodeBalancers, Kubernetes, VPCs, Cloud Firewall and **Managed Databases**. **Object Storage is not in the `us-mia` capability list.** It is listed for `us-lax`, `us-iad-2`, `us-sea` and `us-ord`.
- **Object storage.** The endpoint types page lists `us-mia-1.linodeobjects.com` as a legacy E1 endpoint labelled "LA": "Access to legacy endpoints (E0, E1) labeled with 'LA' is limited." [Akamai: Endpoint types] Object Storage does run in US-MIA: a status incident on 2025-07-01 reported "Object Storage … unavailable" there. [Linode status incident 123nn6qkhgh0]
- **Backups.** "Backups are stored on separate dedicated hardware within the same data center." [Akamai: Backup service]
- **Managed Databases.** The engines are MySQL, PostgreSQL and Valkey (limited availability), with daily backups kept 14 days and point-in-time recovery. **The docs do not say where database backups are stored.** [Akamai: Managed database clusters]

### Vultr, Miami `mia`

- **Products.** The public regions API (`GET https://api.vultr.com/v2/regions`, queried 2026-11-29) lists `mia` Miami with block storage (storage-optimised), load balancers, Kubernetes and DDoS protection. The `/regions/mia/availability` endpoint lists cloud compute and bare-metal plans.
- **Object storage.** The public clusters list (`GET /v2/object-storage/clusters`) has **no Miami cluster**. The nearest is Atlanta (`atl1`, `atl2`).
- **Managed Databases.** The product page lists "Miami, FL US" for PostgreSQL and MySQL. Backups are described as "Automatic, off-site backups … Keep up to 14 days", with no location stated. [Vultr Managed Databases]
- **Replicas.** The docs say replicas can be placed in a different Vultr location from the cluster. This came from search excerpts of docs.vultr.com, not read in full. [Vultr Managed Databases FAQ, via search]

### Other developer platforms with no Florida location

- **Fly.io.** The US regions are `dfw`, `ewr`, `iad`, `lax`, `ord` and `sjc`. Miami (`mia`) is not listed. Managed Postgres is not in any Florida region. [Fly.io regions]
- **Tigris** (object storage used with Fly.io). The regions are `sjc`, `ord`, `iad`, `ams`, `fra`, `lhr`, `sin` and `nrt`, with none in Florida. [Tigris regions]
- **Supabase.** The US regions are AWS `us-west-1`, `us-west-2`, `us-east-1` and `us-east-2`. [Supabase regions]
- **Neon.** The US regions are AWS `us-east-1`, `us-east-2` and `us-west-2`. [Neon regions]
- **Render.** The regions are Oregon, Ohio, Virginia, Frankfurt and Singapore. [Render regions]

### Florida colocation and Florida-based hosts

- **Equinix.** MI1 Miami, MI2 Miami, MI3 Boca Raton and MI6 Doral. [Equinix Miami data centers]
- **Flexential.** Jacksonville, at 4905 Belfort Road, Suite 145, Jacksonville FL 32256. [Flexential Jacksonville] Flexential also has pages titled "Tampa, Florida data centers", not read in full. [Flexential Tampa, via search]
- **Hivelocity.**
  - Locations: Miami (MIA1), Tampa (TPA1, TPA2).
  - Services: dedicated/bare-metal servers, colocation, VPS (TPA2 among its sites), "Cloud Object Storage" and backups.
  - The pages read do not say where the object storage is hosted, and managed databases are not mentioned. [Hivelocity data centers]
- **Atlantic.Net.** Orlando is listed as its "US Southeast" data centre. The page does not say which services run at each site. [Atlantic.Net data centers]
- **Other operators (unverified).** Third-party directories also list EdgeConneX (Jacksonville) and HostDime (Orlando area). These were not verified on the operators' own pages; HostDime's data-centre page returned 404.

## 2. Can backups, replicas and CDN caches be confined to Florida?

| Layer | What the docs say | Consequence for in-state confinement |
| --- | --- | --- |
| AWS Miami LZ: EBS snapshots | "By default, snapshots of Amazon EBS volumes in a Local Zone are stored in Amazon S3 in the parent Region." Local snapshots "are currently supported in Local Zones that support Amazon S3", and Miami does not. [EBS: Local snapshots in Local Zones; LZ features] | Snapshots of Miami volumes go to N. Virginia. In-state backups would need a non-AWS target in Florida. |
| AWS Miami LZ: managed DB | RDS is not available there. | Self-run database on EC2. Backups, replication and failover are yours to build. |
| AWS Outposts | RDS backups can target the Outpost if it has S3 on Outposts. Local backups are not available for Multi-AZ or read replicas. A service link to the Region is required. | Confinable in principle, on a 3-year rack commitment. Some control-plane traffic goes to the parent region. |
| Azure Extended Zones | The control plane stays in the parent region. Site Recovery runs "extended zone to parent region". | No Florida zone confirmed. Disaster recovery would leave the zone. |
| Akamai `us-mia` | Linode Backups stay "within the same data center". Managed DB backup location is undocumented. | Compute backups stay in Florida. Ask Akamai about database backups. Object storage needs special approval. |
| Vultr `mia` | DB backups are "off-site", location unstated. Replicas can be placed in other locations if you choose. | Ask Vultr where the backups live. Replica placement is under your control. |
| Cloudflare D1 / R2 | Only `us`, `eu` and `fedramp` jurisdictions. D1 replicas go "in every available region" within the jurisdiction. | Can be held to the US, not to Florida. |
| Cloudflare Regional Services (CDN) | TLS termination, Workers and cache run only in Florida data centres. Encrypted traffic is still accepted worldwide. Enterprise add-on. | The one CDN found with a Florida-only cache. |
| Vercel CDN and Blob | No Florida region. TLS is decrypted in a Vercel region. Blobs are cached on the CDN for up to a month by default. | Records served through Vercel are decrypted and cached outside Florida. |
| Google Cloud CDN | A global product with "no dependence on location". | No state-level control. |
| AWS CloudFront | The pricing page retrieved describes plans, not edge restrictions. No state-level control was found, but it was not researched in depth. | Open. |

**What this rules out, on the providers' own facts:**

- **A fully managed hyperscaler stack in Florida.** No RDS, Cloud SQL, Azure SQL or OCI database, and no S3, GCS, Azure Blob or OCI Object Storage, runs in Florida except inside a customer-sited Outpost.
- **Serverless and PaaS platforms.** Vercel, Fly.io, Render, Supabase and Neon have no Florida region.
- **Cloudflare R2 and D1 as Florida-only storage.**
- **A Florida-only CDN, except Cloudflare Regional Services.**

**What remains, on the providers' own facts:**

- Akamai `us-mia`: compute, block storage, Managed Databases and limited-access object storage.
- Vultr `mia`: compute, block storage and Managed DB, with no object storage.
- AWS Miami Local Zones: EC2 and EBS, with self-run database and storage, and snapshots that leave Florida unless replaced.
- AWS Outposts in a Florida facility.
- Florida colocation or bare metal: Equinix, Flexential, Hivelocity, Atlantic.Net.
- Cloudflare Regional Services "US State of Florida" in front of any of these.

**Costs.** List prices were not retrieved for any option. Outposts is a 3-year commitment, and Cloudflare Regional Services is an Enterprise add-on with unpublished pricing. Akamai's and Vultr's Miami pricing was not compared.

## 3. What Florida association-website and records vendors say

No vendor examined publicly claims to store records in Florida, and none addresses "maintained within this state".

- **HOA Cloud** (Florida-specific 718/720 platform). Its site footer reads: "Hosted on Vercel and Supabase; data encrypted in transit and at rest; daily backups." Neither Vercel nor Supabase has a Florida region (§ 1). [hoacloud.app]
- **CONDUU** (Florida office in North Palm Beach). It says "Our solutions are hosted on certified data centers", with no location given. The data-privacy page states none either. [CONDUU blog, 2025-11-25; CONDUU data privacy]
- **Snap§720** ("Secure document hosting for Florida HOAs"). It says documents go to "one encrypted location", with no provider or geography named. [snap720.com]
- **PayHOA.** It says "PayHOA infrastructure, based on Amazon Web Services (AWS)", with no region named. [PayHOA blog, 2023-12-29, updated 2026-07-30]
- **DuesIQ, Gray Systems, Mosaic and Vantaca.** The pages read make no hosting-location statement. Gray Systems is based in Howey-in-the-Hills FL, and Mosaic in St. Petersburg FL. [DuesIQ; Gray Systems; Mosaic blog; Vantaca security blog, 2025-02-19]
- **Unverified (search excerpts only; the vendors' pages returned 404):**
  - A MicroHOA post, reportedly on Vantaca, describes hosting on Microsoft Azure, with documents "geo-replicated to another datacenter across the country (minimum of 500 miles)".
  - RealManage/CiraConnect is described as hosted on Rackspace, Azure and Armor, in Azure "central and western US regions".
- **A Florida association law firm (not a vendor).** Hamilton Mikes advises "Cloud storage with the association's website, backed up off-site". It also says records "may be maintained in electronic form so long as they can be converted to written form within a reasonable time". It does not discuss where the servers must be. [Hamilton Mikes: records retention, 2026-09-22]

## Gaps and things to confirm with providers

- AWS: `us-east-1-mia-1a` service list (the features page shows only `mia-2a`), and whether S3 or RDS is planned for Miami.
- Azure: whether any Extended Zone is in Florida. This needs `az edge-zones extended-zone list` on a billable subscription.
- Akamai: where Managed Database backups are stored, and whether Miami object storage access can be granted.
- Vultr: where "off-site" Managed Database backups are stored.
- Hivelocity: where Cloud Object Storage is physically hosted.
- Cloudflare: Regional Services price and entitlement for "US State of Florida".
- AWS Outposts rack prices and minimum configuration, and full RDS on Outposts backup docs.
- CloudFront edge-location controls (not researched).

## Sources (all retrieved 2026-11-29)

- Florida Statutes 2026, § 720.303 — https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0700-0799/0720/Sections/0720.303.html
- AWS Local Zones: available Local Zones — https://docs.aws.amazon.com/local-zones/latest/ug/available-local-zones.html
- AWS Local Zones locations — https://aws.amazon.com/about-aws/global-infrastructure/localzones/locations/
- AWS Local Zones features — https://aws.amazon.com/about-aws/global-infrastructure/localzones/features/
- How AWS Local Zones work — https://docs.aws.amazon.com/local-zones/latest/ug/how-local-zones-work.html
- RDS: Regions, Availability Zones, and Local Zones — https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Concepts.RegionsAndAvailabilityZones.html
- EBS: Local snapshots in Local Zones — https://docs.aws.amazon.com/ebs/latest/userguide/snapshots-localzones.html
- AWS Outposts rack features — https://aws.amazon.com/outposts/rack/features/
- AWS Outposts rack pricing — https://aws.amazon.com/outposts/rack/pricing/
- RDS on Outposts (search excerpts) — https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/rds-on-outposts.html ; https://aws.amazon.com/about-aws/whats-new/2021/11/amazon-rds-backups-aws-outposts
- Google Cloud locations — https://cloud.google.com/about/locations
- Compute Engine regions and zones — https://docs.cloud.google.com/compute/docs/regions-zones
- List of Azure regions — https://learn.microsoft.com/en-us/azure/reliability/regions-list
- Azure Extended Zones overview / FAQ / request access — https://learn.microsoft.com/en-us/azure/extended-zones/overview ; https://learn.microsoft.com/en-us/azure/extended-zones/faq ; https://learn.microsoft.com/en-us/azure/extended-zones/request-access
- OCI regions — https://docs.oracle.com/en-us/iaas/Content/General/Concepts/regions.htm
- DigitalOcean regional availability — https://docs.digitalocean.com/platform/regional-availability/
- Vercel regions — https://vercel.com/docs/regions
- Vercel Blob — https://vercel.com/docs/vercel-blob
- Cloudflare R2 data location — https://developers.cloudflare.com/r2/reference/data-location/
- Cloudflare D1 data location — https://developers.cloudflare.com/d1/configuration/data-location/
- Cloudflare Data Localization region support — https://developers.cloudflare.com/data-localization/region-support/
- Cloudflare Regional Services — https://developers.cloudflare.com/data-localization/regional-services/
- Linode regions API — https://api.linode.com/v4/regions
- Akamai endpoint types — https://techdocs.akamai.com/cloud-computing/docs/endpoint-types
- Akamai backup service — https://techdocs.akamai.com/cloud-computing/docs/backup-service
- Akamai managed databases — https://techdocs.akamai.com/cloud-computing/docs/managed-databases
- Linode status incident (2025-07-01) — https://status.linode.com/incidents/123nn6qkhgh0
- Vultr regions API — https://api.vultr.com/v2/regions ; https://api.vultr.com/v2/regions/mia/availability ; https://api.vultr.com/v2/object-storage/clusters
- Vultr Managed Databases — https://www.vultr.com/products/managed-databases/
- Vultr Managed Databases FAQ (search excerpt) — https://docs.vultr.com/frequently-asked-questions-about-managed-databases
- Fly.io regions — https://docs.fly.io/reference/regions
- Tigris regions — https://www.tigrisdata.com/docs/concepts/regions/
- Supabase regions — https://supabase.com/docs/guides/platform/regions
- Neon regions — https://neon.com/docs/introduction/regions
- Render regions — https://render.com/docs/regions
- Equinix Miami — https://www.equinix.com/data-centers/americas-colocation/united-states-colocation/miami-data-centers
- Flexential Jacksonville — https://www.flexential.com/data-centers/fl/jacksonville/data-center ; Tampa (search listing) — https://www.flexential.com/node/7706
- Hivelocity data centers — https://www.hivelocity.net/data-centers/
- Atlantic.Net data centers — https://www.atlantic.net/data-centers/
- HOA Cloud — https://hoacloud.app/
- CONDUU — https://conduu.com/floridas-new-hoa-condo-website-requirements-what-you-need-to-know-for-2026/ ; https://conduu.com/data-privacy
- Snap§720 — https://snap720.com/
- PayHOA — https://www.payhoa.com/what-to-know-about-data-security-in-an-hoa-software
- DuesIQ — https://duesiq.com/florida-hoa-website-law
- Gray Systems — https://www.graysystems.com/website-service/
- Mosaic — https://mosaichoa.com/blog/florida-condo-hoa-website-compliance-2026/
- Vantaca — https://vantaca.com/blog/how-vantaca-is-raising-the-bar-for-hoa-management-software-security
- Hamilton Mikes — https://hamiltonmikes.com/resources/condominium-law/records-retention/
