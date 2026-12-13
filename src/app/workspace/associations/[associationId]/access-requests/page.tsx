import type { Metadata } from "next";
import Link from "next/link";

import { ACCESS_REQUEST_CHANNELS, PROMPT_AFTER_BUSINESS_DAYS, REFUSAL_LABELS } from "@/lib/access-requests";
import { formatCalendarDate, formatInstant } from "@/lib/format";
import { listAccessRequests, type AccessRequestSummary } from "@/server/owner-area/access-requests";
import { peopleServices } from "@/server/people/runtime";
import { requireManagerOf, wordsOf } from "../../../session";
import { RecordAccessRequestForm } from "./forms";

export const metadata: Metadata = { title: "Access Requests" };

type Props = { params: Promise<{ associationId: string }> };

/** Where a waiting or held request stands, in a few words. */
function openStatus(request: AccessRequestSummary): string {
  const parts: string[] = [];
  if (request.state.kind === "held") {
    parts.push(request.state.newMatches > 0 ? "On hold: a match has appeared on the Roster" : "On hold: awaiting Roster update");
  } else {
    parts.push("Waiting");
  }
  if (request.cleanMatch) parts.push("matches the Roster on name and address");
  return parts.join("; ");
}

/**
 * Access Requests (D-057, D-058): waiting and held ones oldest first, with how
 * long each has waited; then those decided. Requests, originals and decisions
 * are kept and never published (D-060, D-092).
 */
export default async function AccessRequestsPage({ params }: Props) {
  const { associationId } = await params;
  await requireManagerOf(associationId);
  const words = await wordsOf(associationId);
  const { database, clock } = peopleServices();
  const { open, decided, timeZone, today } = await listAccessRequests(database, associationId, clock.now());
  const base = `/associations/${associationId}/access-requests`;

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <h1 className="text-3xl font-semibold">Access Requests</h1>
      <p className="mt-4 max-w-prose">
        {words.parcelOwners}&apos; written requests for Owner Area access, from the website&apos;s form or recorded by you from
        paper or e-mail. Match each to the Roster, then grant it, refuse it with a reason, or hold it until the Roster is
        updated. Requests and decisions are kept for 7 years and never published.
      </p>

      <section aria-labelledby="open-heading" className="mt-10 border-t border-border pt-8">
        <h2 id="open-heading" className="mb-4 text-2xl font-semibold">
          Waiting for a decision ({open.length})
        </h2>
        {open.length === 0 ? (
          <p>No requests are waiting.</p>
        ) : (
          <table className="w-full border-collapse text-left">
            <caption className="sr-only">Access Requests waiting or on hold, oldest first</caption>
            <thead>
              <tr className="border-b-2 border-foreground/60">
                <th scope="col" className="py-2 pr-4">From</th>
                <th scope="col" className="py-2 pr-4">Property address</th>
                <th scope="col" className="py-2 pr-4">Received</th>
                <th scope="col" className="py-2">Status</th>
              </tr>
            </thead>
            <tbody>
              {open.map((request) => (
                <tr key={request.id} className="border-b border-border align-top">
                  <th scope="row" className="py-2 pr-4 font-normal">
                    <Link href={`${base}/${request.id}`} prefetch={false}>
                      {request.name}
                    </Link>
                  </th>
                  <td className="py-2 pr-4">{request.propertyAddress}</td>
                  <td className="py-2 pr-4">
                    {formatCalendarDate(request.receivedOn)}
                    <br />
                    <span className="text-muted-foreground">
                      {ACCESS_REQUEST_CHANNELS[request.channel]}, {request.businessDaysWaiting}{" "}
                      {request.businessDaysWaiting === 1 ? "business day" : "business days"} ago
                    </span>
                  </td>
                  <td className="py-2">
                    {openStatus(request)}
                    {request.overdue && (
                      <p className="mt-1 font-semibold">Waiting more than {PROMPT_AFTER_BUSINESS_DAYS} business days</p>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section aria-labelledby="record-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="record-heading" className="mb-4 text-2xl font-semibold">
          Record a paper or e-mailed request
        </h2>
        <p className="mb-6 max-w-prose">
          For a request that came by post, by hand or by e-mail, including from someone who couldn&apos;t complete the
          website form&apos;s check. Attach the original: it is the written request.
        </p>
        <RecordAccessRequestForm associationId={associationId} today={today} words={words} />
      </section>

      <section aria-labelledby="decided-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="decided-heading" className="mb-4 text-2xl font-semibold">
          Decided
        </h2>
        {decided.length === 0 ? (
          <p>No requests have been granted or refused yet.</p>
        ) : (
          <table className="w-full border-collapse text-left">
            <caption className="sr-only">Access Requests granted or refused, latest first</caption>
            <thead>
              <tr className="border-b-2 border-foreground/60">
                <th scope="col" className="py-2 pr-4">From</th>
                <th scope="col" className="py-2 pr-4">Decision</th>
                <th scope="col" className="py-2">Decided</th>
              </tr>
            </thead>
            <tbody>
              {decided.map((request) => (
                <tr key={request.id} className="border-b border-border align-top">
                  <th scope="row" className="py-2 pr-4 font-normal">
                    <Link href={`${base}/${request.id}`} prefetch={false}>
                      {request.name}
                    </Link>
                  </th>
                  <td className="py-2 pr-4">
                    {request.state.kind === "granted"
                      ? `Granted to ${request.state.grantedTo}`
                      : request.state.kind === "refused"
                        ? `Refused: ${REFUSAL_LABELS[request.state.reason]}`
                        : null}
                  </td>
                  <td className="py-2">
                    {(request.state.kind === "granted" || request.state.kind === "refused") &&
                      `${formatInstant(request.state.decidedAt, timeZone)} by ${request.state.decidedBy}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </main>
  );
}
