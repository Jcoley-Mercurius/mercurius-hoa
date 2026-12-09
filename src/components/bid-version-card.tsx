import {
  BID_CHANNEL_NAMES,
  BID_STATEMENT_NAMES,
  describeAmount,
  describeAnnualEquivalent,
  GENERAL_LIABILITY_NAMES,
  SCOPE_LINE_MARK_NAMES,
  WORKERS_COMP_NAMES,
} from "@/lib/bid-requests";
import { formatCalendarDate, formatInstant } from "@/lib/format";
import { annualEquivalentCents } from "@/server/bid-requests/bid-maths";
import type { BidVersionView } from "@/server/bid-requests/queries";

/**
 * One version of a Bid as recorded on the D-052 form, in the Workspace or the
 * Staff Console: who entered it (D-108), its late and possible-duplicate flags,
 * every field and each Scope Line's mark.
 */

/** What a version card shows: a Workspace version, or one of staff's own Referral's (D-103). */
export type BidVersionDetails = Omit<BidVersionView, "fileId" | "annualEquivalentCents">;

export function BidVersionCard({
  version,
  latest,
  scopeLines,
  timeZone,
  fileHref,
}: {
  version: BidVersionDetails;
  latest: boolean;
  /** The current Scope Lines, in order. With none, the marks aren't shown. */
  scopeLines: readonly { id: string; position: number; description: string }[];
  timeZone: string;
  /** Where the original file opens, or null where it isn't offered. */
  fileHref: string | null;
}) {
  const headingId = `version-${version.version}`;
  const date = (value: string | null) => (value ? formatCalendarDate(value) : "Not stated");
  const cover = (name: string, expires: string | null) => (expires ? `${name}, expires ${formatCalendarDate(expires)}` : name);
  const text = (value: string | null) => value ?? "None given";
  return (
    <li aria-labelledby={headingId} className="rounded-md border-2 border-border p-5">
      <h3 id={headingId} className="text-xl font-semibold">
        Version {version.version}
        {latest && " (latest)"}
      </h3>
      <p className="mt-1 text-muted-foreground">
        Entered by {version.enteredBy.name}
        {version.enteredBy.kind === "staff" && ", Mercurius Staff"}, {formatInstant(version.recordedAt, timeZone)}
      </p>
      {version.reason && (
        <p className="mt-2">
          <strong>Why a new version:</strong> {version.reason}
        </p>
      )}
      {version.late && (
        <p className="mt-3 max-w-prose rounded-md bg-notice p-3 text-notice-foreground">
          <strong>Late:</strong> received after the bid due date. It is recorded all the same; the due date is advisory.
        </p>
      )}
      {version.possibleDuplicateOf !== null && (
        <p className="mt-3 max-w-prose rounded-md bg-notice p-3 text-notice-foreground">
          <strong>Possible duplicate:</strong> received the same day as version {version.possibleDuplicateOf}. Check it
          isn&apos;t the same Bid entered twice. Both versions are kept.
        </p>
      )}
      <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-[16rem_1fr]">
        {fileHref && (
          <>
            <dt className="font-semibold">Original file</dt>
            <dd>
              <a href={fileHref}>Version {version.version} as received (PDF)</a>
            </dd>
          </>
        )}
        <dt className="font-semibold">Received</dt>
        <dd>
          {formatCalendarDate(version.receivedOn)}, by {BID_CHANNEL_NAMES[version.channel].toLowerCase()}
        </dd>
        <dt className="font-semibold">Amount</dt>
        <dd>{describeAmount(version.amountCents, version.priceBasis)}</dd>
        <dt className="font-semibold">Annual equivalent</dt>
        <dd>{describeAnnualEquivalent(annualEquivalentCents(version.amountCents, version.priceBasis))}</dd>
        <dt className="font-semibold">Price terms</dt>
        <dd className="whitespace-pre-line">{text(version.priceTerms)}</dd>
        <dt className="font-semibold">Term offered</dt>
        <dd>{version.termMonths === null ? "Not stated" : `${version.termMonths} months`}</dd>
        <dt className="font-semibold">Start offered</dt>
        <dd>{date(version.startOn)}</dd>
        <dt className="font-semibold">Board may cancel on 30 days&apos; notice</dt>
        <dd>{BID_STATEMENT_NAMES[version.thirtyDayCancellation]}</dd>
        <dt className="font-semibold">General liability</dt>
        <dd>{cover(GENERAL_LIABILITY_NAMES[version.generalLiability], version.generalLiabilityExpiresOn)}</dd>
        <dt className="font-semibold">Workers&apos; compensation</dt>
        <dd>{cover(WORKERS_COMP_NAMES[version.workersComp], version.workersCompExpiresOn)}</dd>
        <dt className="font-semibold">Beyond the scope</dt>
        <dd className="whitespace-pre-line">{text(version.beyondScope)}</dd>
        <dt className="font-semibold">Other exclusions</dt>
        <dd className="whitespace-pre-line">{text(version.otherExclusions)}</dd>
        <dt className="font-semibold">Licences stated (not verified)</dt>
        <dd className="whitespace-pre-line">{text(version.licencesStated)}</dd>
      </dl>
      {scopeLines.length > 0 && (
        <table className="mt-5 w-full max-w-3xl border-collapse text-left">
          <caption className="mb-2 text-left font-semibold">Scope Lines, version {version.version}</caption>
          <thead>
            <tr className="border-b-2 border-border">
              <th scope="col" className="py-2 pr-4">
                Scope Line
              </th>
              <th scope="col" className="py-2 pr-4">
                Marked
              </th>
              <th scope="col" className="py-2">
                Note or extra cost
              </th>
            </tr>
          </thead>
          <tbody>
            {scopeLines.map((line) => {
              const mark = version.marks.find((m) => m.scopeLineId === line.id);
              return (
                <tr key={line.id} className="border-b border-border">
                  <th scope="row" className="py-2 pr-4 font-normal">
                    {line.position}. {line.description}
                  </th>
                  <td className="py-2 pr-4">{SCOPE_LINE_MARK_NAMES[mark?.mark ?? "not_stated"]}</td>
                  <td className="py-2">{mark?.note ?? ""}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </li>
  );
}
