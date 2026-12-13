import type { Metadata } from "next";

import { describeAmount, describeAnnualEquivalent } from "@/lib/bid-requests";
import { formatCalendarDate, formatInstant } from "@/lib/format";
import type { BidSummary } from "@/server/bid-requests/bid-summary";
import { ownerBidLists, type OwnerBidListVersion } from "@/server/owner-area/bid-lists";
import { ownerAreaServices } from "@/server/people/runtime";
import { publicSite } from "../../load";
import { NoAccess, OwnerAreaFrame } from "../../owner-area-frame";
import { requireVisitor } from "../../owner-session";

export const metadata: Metadata = { title: "Bid Lists" };

type Props = { params: Promise<{ subdomain: string }> };

/**
 * The Bid Lists (D-013, D-046; § 720.303(4)(b)1.e): for each Bid Request, the
 * Bids received, with each Vendor, amount and date received, for 12 months after
 * bidding closed. A correction shows as "Corrected <time>" with every earlier
 * version. Never who published or authorised it (D-010). A condominium's list
 * carries a Bid Summary of each Bid over $500 (D-261, D-278), never the Bid
 * itself or the Vendor's contact details (D-013).
 */
export default async function BidListsPage({ params }: Props) {
  const { subdomain } = await params;
  const site = await publicSite(subdomain);
  const visitor = await requireVisitor(site, "/owner-area/bid-lists");
  if (visitor.kind === "no-access") return <NoAccess site={site} suspended={visitor.suspended} />;
  const { database, clock } = ownerAreaServices();
  const lists = await ownerBidLists(database, site.associationId, clock.now());

  return (
    <OwnerAreaFrame subdomain={subdomain} site={site} visitor={visitor} current="/owner-area/bid-lists">
      <h1 className="text-3xl font-semibold">Bid Lists</h1>
      <p className="mt-4 max-w-prose">
        The Bids the Association received for its contracts, listed after bidding closed. Each list stays here for 12
        months after bidding closed.
      </p>

      {lists.length === 0 ? (
        <p className="mt-8">No Bid Lists have been published in the past 12 months.</p>
      ) : (
        lists.map((list) => {
          const headingId = `bid-list-${list.bidRequestId}`;
          const corrected = list.previousVersions.length > 0;
          return (
            <article key={list.bidRequestId} aria-labelledby={headingId} className="mt-8 rounded-lg border-2 border-border p-6">
              <h2 id={headingId} className="text-xl font-semibold">
                {list.title}
              </h2>
              <p className="mt-1">Bidding closed {formatCalendarDate(list.closedOn)}.</p>
              {corrected && <p className="mt-2 font-semibold">Corrected {formatInstant(list.publishedAt, site.timeZone)}</p>}

              <BidTable version={list} caption={`Bids received for ${list.title}`} />

              {list.bidSummaries && <BidSummaries summaries={list.bidSummaries} headingId={`${headingId}-summaries`} />}

              <p className="mt-5 text-muted-foreground">
                {corrected ? "First published" : "Published"} {formatInstant(list.firstPublishedAt, site.timeZone)}
              </p>

              {corrected && (
                <details className="mt-3">
                  <summary className="cursor-pointer underline underline-offset-4">
                    Previous versions<span className="sr-only"> of this Bid List</span>
                  </summary>
                  <ol className="mt-3 space-y-4">
                    {list.previousVersions.map((version) => {
                      const published = formatInstant(version.publishedAt, site.timeZone);
                      return (
                        <li key={version.publishedAt.toISOString()} className="rounded-md border-2 border-border p-4">
                          <h3 className="text-lg font-semibold">Published {published}</h3>
                          {version.closedOn !== list.closedOn && (
                            <p className="mt-1">Bidding closed {formatCalendarDate(version.closedOn)}.</p>
                          )}
                          <BidTable version={version} caption={`Bids received for ${list.title}, as published ${published}`} />
                        </li>
                      );
                    })}
                  </ol>
                </details>
              )}
            </article>
          );
        })
      )}
    </OwnerAreaFrame>
  );
}

function BidTable({ version, caption }: { version: OwnerBidListVersion; caption: string }) {
  if (version.entries.length === 0) return <p className="mt-3">No Bids are listed.</p>;
  return (
    <table className="mt-4 w-full border-collapse text-left">
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr className="border-b-2 border-foreground/60">
          <th scope="col" className="py-2 pr-4">
            Vendor
          </th>
          <th scope="col" className="py-2 pr-4">
            Amount
          </th>
          <th scope="col" className="py-2">
            Received
          </th>
        </tr>
      </thead>
      <tbody>
        {version.entries.map((entry) => (
          <tr key={entry.candidateId} className="border-b border-border">
            <th scope="row" className="py-2 pr-4 font-semibold">
              {entry.businessName}
              {entry.referralFee && <span className="block text-sm font-normal">{entry.referralFee}</span>}
            </th>
            <td className="py-2 pr-4">{describeAmount(entry.amountCents, entry.priceBasis)}</td>
            <td className="py-2">{formatCalendarDate(entry.receivedOn)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** A condominium's Bid Summaries, one for each Bid over $500 (D-261, D-278). */
function BidSummaries({ summaries, headingId }: { summaries: BidSummary[]; headingId: string }) {
  return (
    <section aria-labelledby={headingId} className="mt-6">
      <h3 id={headingId} className="text-lg font-semibold">
        Bid Summaries
      </h3>
      {summaries.length === 0 ? (
        <p className="mt-2">No Bid is over $500, so there are no Bid Summaries.</p>
      ) : (
        <>
          <p className="mt-2 max-w-prose">A summary of each Bid over $500.</p>
          <ul className="mt-3 space-y-4">
            {summaries.map((summary) => (
              <li key={summary.candidateId} className="rounded-md border-2 border-border p-4">
                <h4 className="font-semibold">{summary.businessName}</h4>
                <dl className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-[max-content_1fr]">
                  <dt className="font-semibold">Amount</dt>
                  <dd>{describeAmount(summary.amountCents, summary.priceBasis)}</dd>
                  <dt className="font-semibold">Annual equivalent</dt>
                  <dd>{describeAnnualEquivalent(summary.annualEquivalentCents)}</dd>
                  <dt className="font-semibold">Term</dt>
                  <dd>{summary.termMonths === null ? "Not stated" : `${summary.termMonths} months`}</dd>
                  <dt className="font-semibold">Start date</dt>
                  <dd>{summary.startOn === null ? "Not stated" : formatCalendarDate(summary.startOn)}</dd>
                  <dt className="font-semibold">Received</dt>
                  <dd>{formatCalendarDate(summary.receivedOn)}</dd>
                  <dt className="font-semibold">Included</dt>
                  <dd>{summary.included.length === 0 ? "None stated" : summary.included.join("; ")}</dd>
                  <dt className="font-semibold">Excluded</dt>
                  <dd>{summary.excluded.length === 0 ? "None stated" : summary.excluded.join("; ")}</dd>
                </dl>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
