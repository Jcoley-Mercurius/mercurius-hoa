import type { Metadata } from "next";
import Link from "next/link";

import { publicSite } from "../load";
import { NoAccess, OwnerAreaFrame } from "../owner-area-frame";
import { requireVisitor } from "../owner-session";

export const metadata: Metadata = { title: "Owner Area" };

type Props = { params: Promise<{ subdomain: string }> };

/**
 * The Owner Area's home: links to the Association's documents, meeting documents, meeting notices,
 * current contracts, Bid Lists and the owner's own details. Open only to Parcel Owners the Roster gives access (D-018).
 */
export default async function OwnerArea({ params }: Props) {
  const { subdomain } = await params;
  const site = await publicSite(subdomain);
  const visitor = await requireVisitor(site, "/owner-area");
  if (visitor.kind === "no-access") return <NoAccess site={site} suspended={visitor.suspended} />;

  return (
    <OwnerAreaFrame subdomain={subdomain} site={site} visitor={visitor} current="/owner-area">
      <h1 className="text-3xl font-semibold">Owner Area</h1>
      <p className="mt-4 max-w-prose text-lg">
        The protected part of {site.displayName}&apos;s website, for {site.words.parcelOwners}.
      </p>
      <ul className="mt-8 space-y-4">
        <li>
          <Link href="/owner-area/documents" className="text-lg font-semibold">
            Association documents
          </Link>
          <p className="max-w-prose">
            The governing documents, rules, budgets, financial reports, insurance policies and other records the
            Association posts.
          </p>
        </li>
        <li>
          <Link href="/owner-area/meetings" className="text-lg font-semibold">
            Meeting documents
          </Link>
          <p className="max-w-prose">
            The documents posted for meetings, such as proposed contracts and amendments, under each meeting&apos;s
            agenda.
          </p>
        </li>
        <li>
          <Link href="/owner-area/your-details" className="text-lg font-semibold">
            Your details
          </Link>
          <p className="max-w-prose">Your name, {site.words.parcels} and mailing address as the Association holds them, and your e-mail notice consent.</p>
        </li>
        <li>
          <Link href="/notices" className="text-lg font-semibold">
            Meeting notices
          </Link>
          <p className="max-w-prose">Notices of Board and {site.words.membersMeetings.toLowerCase()}, with their agendas.</p>
        </li>
        <li>
          <Link href="/owner-area/contracts" className="text-lg font-semibold">
            Current contracts
          </Link>
          <p className="max-w-prose">
            The Association&apos;s current contracts, such as its management agreement and service contracts, with their
            dates.
          </p>
        </li>
        <li>
          <Link href="/owner-area/bid-lists" className="text-lg font-semibold">
            Bid Lists
          </Link>
          <p className="max-w-prose">The Bids received for the Association&apos;s contracts, for 12 months after bidding closed.</p>
        </li>
      </ul>
    </OwnerAreaFrame>
  );
}
