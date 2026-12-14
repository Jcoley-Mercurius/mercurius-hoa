import type { Metadata } from "next";

import { sectionInfo } from "@/lib/association-documents";
import { formatCalendarDate, formatFileSize } from "@/lib/format";
import { ownerContracts } from "@/server/owner-area/contracts";
import { ownerAreaServices } from "@/server/people/runtime";
import { publicSite } from "../../load";
import { NoAccess, OwnerAreaFrame } from "../../owner-area-frame";
import { requireVisitor } from "../../owner-session";

export const metadata: Metadata = { title: "Current contracts" };

type Props = { params: Promise<{ subdomain: string }> };

/**
 * The list of current executory contracts (D-047, D-086; § 720.303(4)(b)1.e):
 * each Contract from its start date to its end date, with the party, subject,
 * start, end or "No fixed end date", whether the Board may cancel on 30 days'
 * notice, and its document when Published. Never any value (L-4).
 */
export default async function CurrentContractsPage({ params }: Props) {
  const { subdomain } = await params;
  const site = await publicSite(subdomain);
  const visitor = await requireVisitor(site, "/owner-area/contracts");
  if (visitor.kind === "no-access") return <NoAccess site={site} suspended={visitor.suspended} />;
  const { database, clock } = ownerAreaServices();
  const contracts = await ownerContracts(database, site.associationId, clock.now());

  return (
    <OwnerAreaFrame subdomain={subdomain} site={site} visitor={visitor} current="/owner-area/contracts">
      <h1 className="text-3xl font-semibold">Current contracts</h1>
      <p className="mt-4 max-w-prose">
        Every current contract or document under which {site.displayName} or its {site.words.parcelOwners} have an obligation
        ({sectionInfo("contracts_and_bids", site.chapter).citation}), from the day it starts until it ends.
      </p>

      {contracts.length === 0 ? (
        <p className="mt-8">No current contracts are listed.</p>
      ) : (
        <div className="mt-8 overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <caption className="sr-only">Current executory contracts</caption>
            <thead>
              <tr className="border-b-2 border-foreground/60">
                <th scope="col" className="py-2 pr-4">
                  Party
                </th>
                <th scope="col" className="py-2 pr-4">
                  Subject
                </th>
                <th scope="col" className="py-2 pr-4">
                  Start
                </th>
                <th scope="col" className="py-2 pr-4">
                  End
                </th>
                <th scope="col" className="py-2 pr-4">
                  Board may cancel on 30 days&apos; notice
                </th>
                <th scope="col" className="py-2">
                  Document
                </th>
              </tr>
            </thead>
            <tbody>
              {contracts.map((contract) => (
                <tr key={contract.contractId} className="border-b border-border align-top">
                  <th scope="row" className="py-2 pr-4 font-semibold">
                    {contract.party}
                  </th>
                  <td className="py-2 pr-4">{contract.subject}</td>
                  <td className="py-2 pr-4">{formatCalendarDate(contract.startsOn)}</td>
                  <td className="py-2 pr-4">{contract.endsOn ? formatCalendarDate(contract.endsOn) : "No fixed end date"}</td>
                  <td className="py-2 pr-4">{contract.thirtyDayCancellation ? "Yes" : "No"}</td>
                  <td className="py-2">
                    {contract.document ? (
                      <>
                        <a href={`/owner-area/contracts/${contract.document.publicationId}`}>
                          Contract<span className="sr-only"> with {contract.party}</span>
                        </a>{" "}
                        (PDF, {formatFileSize(contract.document.sizeBytes)})
                        <p className="text-muted-foreground">Posted {formatCalendarDate(contract.document.postedOn)}.</p>
                      </>
                    ) : (
                      "Not posted"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </OwnerAreaFrame>
  );
}
