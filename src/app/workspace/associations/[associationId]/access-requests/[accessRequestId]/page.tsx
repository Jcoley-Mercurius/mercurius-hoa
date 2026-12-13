import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { ACCESS_REQUEST_CHANNELS, PROMPT_AFTER_BUSINESS_DAYS, REFUSAL_LABELS } from "@/lib/access-requests";
import type { Words } from "@/lib/words";
import { formatCalendarDate, formatInstant } from "@/lib/format";
import { personKey, viewAccessRequest, type SuggestedPerson } from "@/server/owner-area/access-requests";
import { peopleServices } from "@/server/people/runtime";
import { listReminders } from "@/server/reminders/queries";
import { remindersOn } from "@/server/reminders/reminders";
import { requireManagerOf, wordsOf } from "../../../../session";
import { RecordReminders } from "../../reminders";
import { GrantForm, GrantToOtherForm, HoldForm, RefuseForm } from "../forms";

export const metadata: Metadata = { title: "Access Request" };

type Props = {
  params: Promise<{ associationId: string; accessRequestId: string }>;
  searchParams: Promise<{ done?: string }>;
};

const DONE: Record<string, string> = {
  recorded: "The request was recorded. Match it to the Roster below.",
  granted: "Granted. A link to set up the login was e-mailed to the requester.",
  refused: "Refused. The reason was e-mailed to the requester.",
  held: "Put on hold. It will be offered again when the Roster gains someone who matches.",
};

/** What matched, in words. */
function matchWords(s: SuggestedPerson, { parcel }: Words): string {
  if (s.clean) return s.nameMatch === "entity" ? "Entity name and address match" : "Name and address match";
  const matched: string[] = [];
  if (s.parcelMatch) matched.push(`Holds the ${parcel} at that address (${s.parcelMatch.parcelId})`);
  if (s.nameMatch === "exact") matched.push("Name matches, at a different address");
  if (s.nameMatch === "entity") matched.push("Acts for the entity named, at a different address");
  if (s.sameSurname) matched.push("same surname");
  return matched.join("; ");
}

/**
 * The matching screen (D-058): one request, the people on the Roster it may be
 * from, and the Manager's three choices. Never published (D-092).
 */
export default async function AccessRequestPage({ params, searchParams }: Props) {
  const { associationId, accessRequestId } = await params;
  const { done } = await searchParams;
  await requireManagerOf(associationId);
  const words = await wordsOf(associationId);
  const { database, clock } = peopleServices();
  const now = clock.now();
  const [request, reminders] = await Promise.all([
    viewAccessRequest(database, associationId, accessRequestId, now),
    listReminders(database, associationId, now),
  ]);
  if (!request) notFound();
  const open = request.state.kind === "waiting" || request.state.kind === "held";
  const { timeZone } = request;

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <p className="mb-2">
        <Link href={`/associations/${associationId}/access-requests`}>Access Requests</Link>
      </p>
      <h1 className="text-3xl font-semibold">Access Request from {request.name}</h1>
      <RecordReminders
        associationId={associationId}
        reminders={remindersOn(reminders, { kind: "access_request", id: accessRequestId })}
        timeZone={timeZone}
      />
      <p role="status" className="mt-4 min-h-6 font-semibold text-success">
        {done ? DONE[done] : null}
      </p>

      <section aria-labelledby="request-heading" className="mt-6">
        <h2 id="request-heading" className="sr-only">
          The request
        </h2>
        <dl className="grid max-w-3xl grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-[auto_1fr]">
          <dt className="font-semibold">Status</dt>
          <dd>
            {request.state.kind === "waiting" && "Waiting for a decision"}
            {request.state.kind === "held" &&
              `On hold since ${formatInstant(request.state.heldAt, timeZone)} (${request.state.decidedBy}): ${request.state.note}`}
            {request.state.kind === "granted" &&
              `Granted to ${request.state.grantedTo} on ${formatInstant(request.state.decidedAt, timeZone)} by ${request.state.decidedBy}`}
            {request.state.kind === "refused" &&
              `Refused on ${formatInstant(request.state.decidedAt, timeZone)} by ${request.state.decidedBy}: ${REFUSAL_LABELS[request.state.reason]}${request.state.detail ? `. ${request.state.detail}` : ""}`}
            {request.overdue && (
              <p className="mt-1 font-semibold">
                Waiting {request.businessDaysWaiting} business days: more than {PROMPT_AFTER_BUSINESS_DAYS}.
              </p>
            )}
          </dd>
          <dt className="font-semibold">Received</dt>
          <dd>
            {formatCalendarDate(request.receivedOn)}, {ACCESS_REQUEST_CHANNELS[request.channel].toLowerCase()}
            {request.recordedBy && `, recorded by ${request.recordedBy}`}
          </dd>
          <dt className="font-semibold">Name given</dt>
          <dd>{request.name}</dd>
          <dt className="font-semibold">Property address given</dt>
          <dd>{request.propertyAddress}</dd>
          <dt className="font-semibold">E-mail for the login</dt>
          <dd>{request.email}</dd>
          <dt className="font-semibold">Telephone</dt>
          <dd>{request.telephone ?? "Not given"}</dd>
          {request.statement && (
            <>
              <dt className="font-semibold">Statement ticked</dt>
              <dd>{request.statement}</dd>
            </>
          )}
          {request.file && (
            <>
              <dt className="font-semibold">Original</dt>
              <dd>
                <a href={`/associations/${associationId}/files/${request.file.id}`} target="_blank" rel="noopener">
                  Open the original request ({request.file.contentType === "application/pdf" ? "PDF" : "image"})
                </a>
              </dd>
            </>
          )}
        </dl>
      </section>

      {open && (
        <>
          <section aria-labelledby="match-heading" className="mt-10 border-t border-border pt-8">
            <h2 id="match-heading" className="mb-2 text-2xl font-semibold">
              Who on the Roster it may be from
            </h2>
            <p className="mb-6 max-w-prose">
              People whose name matches, or who hold a {words.parcel} at the address given. Granting e-mails a link to set
              up the login, where they confirm their {words.parcels}.
            </p>
            {request.suggestions.length === 0 ? (
              <p className="max-w-prose">
                Nobody on the Roster matches this name or address. If they&apos;ve bought recently, put the request on hold
                and update the Roster; it will be offered again.
              </p>
            ) : (
              <ul className="space-y-6">
                {request.suggestions.map((s) => {
                  const key = personKey(s.person);
                  return (
                    <li key={key} className="rounded-md border-2 border-border p-4">
                      <p className="text-lg font-semibold">
                        <Link href={`/associations/${associationId}/roster/owners/${s.ownerId}`} prefetch={false}>
                          {s.name}
                        </Link>
                        {s.onBehalfOf && (
                          <span className="font-normal">
                            {" "}
                            for {s.onBehalfOf.name} ({s.onBehalfOf.basis})
                          </span>
                        )}
                      </p>
                      <p className="mt-1">{matchWords(s, words)}</p>
                      {s.newSinceHold && <p className="mt-1 font-semibold">New on the Roster since the request was put on hold</p>}
                      <p className="mt-1 text-muted-foreground">
                        {s.parcels.length === 1 ? words.parcel : words.parcels}:{" "}
                        {s.parcels.map((p) => `${p.parcelId}, ${p.propertyAddress}`).join("; ")}
                      </p>
                      {s.hasLogin ? (
                        <p className="mt-3">Already has an Owner Area login. If this request is theirs, refuse it as a duplicate.</p>
                      ) : (
                        <GrantForm associationId={associationId} accessRequestId={request.id} personKey={key} name={s.name} />
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {request.others.length > 0 && (
              <details className="mt-6">
                <summary className="cursor-pointer underline underline-offset-4">Grant to someone else on the Roster</summary>
                <GrantToOtherForm associationId={associationId} accessRequestId={request.id} others={request.others} words={words} />
              </details>
            )}
          </section>

          <section aria-labelledby="refuse-heading" className="mt-10 border-t border-border pt-8">
            <h2 id="refuse-heading" className="mb-4 text-2xl font-semibold">
              Refuse
            </h2>
            <RefuseForm associationId={associationId} accessRequestId={request.id} />
          </section>

          <section aria-labelledby="hold-heading" className="mt-10 border-t border-border pt-8">
            <h2 id="hold-heading" className="mb-4 text-2xl font-semibold">
              {request.state.kind === "held" ? "Keep on hold" : "Put on hold"}
            </h2>
            <HoldForm associationId={associationId} accessRequestId={request.id} />
          </section>
        </>
      )}

      <section aria-labelledby="history-heading" className="mt-10 border-t border-border pt-8">
        <h2 id="history-heading" className="mb-4 text-2xl font-semibold">
          History
        </h2>
        <ol className="space-y-2">
          <li>
            {formatInstant(request.recordedAt, timeZone)}:{" "}
            {request.channel === "online" ? "Sent from the website's form." : `Recorded by ${request.recordedBy}.`}
          </li>
          {request.history.map((entry, index) => (
            <li key={index}>
              {formatInstant(entry.decidedAt, timeZone)}, {entry.decidedBy}: {entry.description}
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}
