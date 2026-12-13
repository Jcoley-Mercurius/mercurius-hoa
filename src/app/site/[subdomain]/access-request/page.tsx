import type { Metadata } from "next";
import Link from "next/link";

import { accessRequestStatement } from "@/server/owner-area/access-requests";
import { defaultHumanCheck } from "@/server/site/human-check";
import { AccessRequestForm } from "../access-request-form";
import { publicSite } from "../load";
import { FirmContact } from "../owner-area-frame";

export const metadata: Metadata = { title: "Ask for Owner Area access" };

type Props = {
  params: Promise<{ subdomain: string }>;
  searchParams: Promise<{ sent?: string }>;
};

/**
 * The public Access Request form (D-057), linked from the homepage and the
 * Owner Area sign-in page. It isn't a required posting, so it fits D-014.
 */
export default async function AccessRequestPage({ params, searchParams }: Props) {
  const { subdomain } = await params;
  const { sent } = await searchParams;
  const site = await publicSite(subdomain);

  if (sent) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-10">
        <h1 className="mb-6 text-3xl font-semibold">Your request has been sent</h1>
        <div role="status" className="max-w-prose space-y-4">
          <p>
            We&apos;ve e-mailed a receipt to the address you gave. {site.firm.name} will check your request against the
            Association&apos;s Roster of {site.words.parcelOwners}, then e-mail you a link to set up your login, or why it
            couldn&apos;t be granted.
          </p>
          <p>
            If you don&apos;t hear back, contact <FirmContact site={site} />.
          </p>
        </div>
        <p className="mt-8">
          <Link href="/">Back to the {site.displayName} homepage</Link>
        </p>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-3xl px-6 py-10">
      <h1 className="mb-6 text-3xl font-semibold">Ask for Owner Area access</h1>
      <div className="mb-8 max-w-prose space-y-4">
        <p>
          The Owner Area holds {site.displayName}&apos;s official documents for {site.words.parcelOwners}. If you own a{" "}
          {site.words.parcel} here, ask for access below. {site.firm.name} checks every request against the
          Association&apos;s Roster of {site.words.parcelOwners} before granting it.
        </p>
        <p>
          Tenants and other residents who don&apos;t own a {site.words.parcel} can&apos;t have access. Already have a login?{" "}
          <Link href="/sign-in">Sign in</Link>.
        </p>
      </div>
      <AccessRequestForm
        subdomain={subdomain}
        statement={accessRequestStatement(site.displayName, site.words)}
        parcel={site.words.parcel}
        widget={defaultHumanCheck().widget}
        fallback={<FirmContact site={site} />}
      />
    </main>
  );
}
