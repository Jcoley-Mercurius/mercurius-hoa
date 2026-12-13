import Link from "next/link";

import type { OwnerAreaVisitor } from "@/server/owner-area/sign-in";
import type { PublicSite } from "@/server/site/public-site";
import { noAccessMessage, suspendedMessage } from "./owner-copy";
import { AcknowledgeBannerForm, OwnerSignOutButton } from "./owner-forms";

/**
 * The Owner Area's frame. Each page checks access itself, on every request
 * (D-060): a layout isn't re-run when moving between its pages.
 */

/** The Management Firm, for corrections and help: its name, telephone and e-mail. */
export function FirmContact({ site }: { site: PublicSite }) {
  const { firm } = site;
  return (
    <>
      {firm.name}
      {firm.phone && (
        <>
          {" "}
          at <a href={`tel:${firm.phone.replace(/[^\d+]/g, "")}`}>{firm.phone}</a>
        </>
      )}
      {firm.email && (
        <>
          {firm.phone ? " or " : " at "}
          <a href={`mailto:${firm.email}`}>{firm.email}</a>
        </>
      )}
    </>
  );
}

/** What a signed-in login without access sees: a clear refusal (D-018), or that it is suspended (D-060). */
export function NoAccess({ site, suspended }: { site: PublicSite; suspended: boolean }) {
  return (
    <main className="mx-auto max-w-3xl px-6 py-10">
      <h1 className="mb-6 text-3xl font-semibold">{suspended ? "Owner Area access suspended" : "No Owner Area access"}</h1>
      <p role="alert" className="mb-6 max-w-prose">
        {suspended ? suspendedMessage(site) : noAccessMessage(site)}
      </p>
      <OwnerSignOutButton />
    </main>
  );
}

const NAV = [
  { href: "/owner-area", label: "Owner Area" },
  { href: "/owner-area/documents", label: "Association documents" },
  { href: "/owner-area/meetings", label: "Meeting documents" },
  { href: "/owner-area/contracts", label: "Current contracts" },
  { href: "/owner-area/bid-lists", label: "Bid Lists" },
  { href: "/owner-area/your-details", label: "Your details" },
  { href: "/owner-area/your-login", label: "Your login" },
] as const;

export function OwnerAreaFrame({
  subdomain,
  site,
  visitor,
  current,
  children,
}: {
  subdomain: string;
  site: PublicSite;
  visitor: Extract<OwnerAreaVisitor, { kind: "owner" }>;
  current: (typeof NAV)[number]["href"];
  children: React.ReactNode;
}) {
  const bannerDue = visitor.identities.some((identity) => !identity.bannerAcknowledged);
  return (
    <>
      <nav aria-label="Owner Area" className="border-b border-border">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-x-6 gap-y-3 px-6 py-3">
          <ul className="flex flex-wrap gap-x-6">
            {NAV.map((item) => (
              <li key={item.href}>
                <Link href={item.href} aria-current={item.href === current ? "page" : undefined} className="font-semibold">
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
          <p className="ml-auto">Signed in as {visitor.person.name}</p>
          <OwnerSignOutButton />
        </div>
      </nav>
      <main className="mx-auto max-w-3xl px-6 py-10">
        {bannerDue && (
          <section aria-labelledby="dont-share-heading" className="mb-10 rounded-lg border-2 border-primary p-6">
            <h2 id="dont-share-heading" className="text-xl font-semibold">
              Don&apos;t share your login
            </h2>
            <p className="mt-2 max-w-prose">
              This area is for {site.words.parcelOwners} of {site.displayName}. Don&apos;t share your login: each owner has their
              own.
            </p>
            <AcknowledgeBannerForm subdomain={subdomain} />
          </section>
        )}
        {children}
      </main>
    </>
  );
}
