import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { certificateKindLabel } from "@/lib/association-documents";
import { formatCalendarDate, formatInstant } from "@/lib/format";
import { countsForTakingOffice } from "@/server/association-documents/director-certification";
import { getDirectorEntry } from "@/server/association-documents/queries";
import { getAssociationRecord } from "@/server/associations/queries";
import { localDate } from "@/server/clock/calendar";
import { peopleServices } from "@/server/people/runtime";
import { listReminders } from "@/server/reminders/queries";
import { remindersOn } from "@/server/reminders/reminders";
import { requireManagerOf } from "../../../../../session";
import { RecordReminders } from "../../../reminders";
import { describeStanding } from "../../describe";
import { AddCertificateForm, DirectorLeftForm } from "../../forms";

type Props = {
  params: Promise<{ associationId: string; directorEntryId: string }>;
  searchParams: Promise<{ added?: string }>;
};

export const metadata: Metadata = { title: "Director certification" };

/**
 * One director's entry in Director certifications (D-093; § 720.303(4)(b)1.i,
 * § 720.3033(1)(a); L-27): when they were elected or appointed, where their
 * certification stands (pending with its 90-day date, or certified with its
 * 4-year renewal date), each certificate added to the entry, Add certificate,
 * and Mark no longer serving. This isn't a Board roster: the authorising
 * director of a Publish is always typed (D-010). Their open Reminders (S6 to S8)
 * head the page (D-134).
 *
 * A condominium director's entry (§ 718.111(12)(g)2.j, § 718.112(2)(d)5.b.;
 * D-282) takes the written certification too, names what is still missing, and
 * says why a certificate dated more than 1 year before they took office doesn't
 * count. Once overdue it says they are suspended from the board until they file;
 * the app never changes their status.
 */
export default async function DirectorEntryPage({ params, searchParams }: Props) {
  const { associationId, directorEntryId } = await params;
  const { added } = await searchParams;
  await requireManagerOf(associationId);
  const { database, clock } = peopleServices();
  const now = clock.now();
  const [director, record, reminders] = await Promise.all([
    getDirectorEntry(database, associationId, directorEntryId, now),
    getAssociationRecord(database, associationId),
    listReminders(database, associationId, now),
  ]);
  if (!director) notFound();
  const timeZone = record?.timeZone ?? "America/New_York";
  const chapter = record?.governingChapter ?? "720";
  const condominium = chapter === "718";
  const serving = director.departure === null;
  const suspended =
    condominium && director.standing.kind === "pending" && director.standing.dueOn < localDate(now, timeZone);

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <p className="mb-4">
        <Link href={`/associations/${associationId}/documents#section-director_certifications`} prefetch={false}>
          Association documents
        </Link>
      </p>
      <h1 className="text-3xl font-semibold">{director.directorName}</h1>
      <p className="mt-1 text-lg text-muted-foreground">
        Director certification ({condominium ? "§ 718.111(12)(g)2.j" : "§ 720.303(4)(b)1.i"})
      </p>
      <RecordReminders
        associationId={associationId}
        reminders={remindersOn(reminders, { kind: "director", id: director.id })}
        timeZone={timeZone}
      />
      {added && (
        <p role="status" className="mt-4 font-semibold text-success">
          Director added. Add their certificate below when you have it.
        </p>
      )}

      <dl className="mt-6 grid max-w-3xl grid-cols-[auto_1fr] gap-x-6 gap-y-2">
        <dt className="font-semibold">{director.tookOfficeBy === "appointed" ? "Appointed" : "Elected"}</dt>
        <dd>{formatCalendarDate(director.tookOfficeOn)}</dd>
        <dt className="font-semibold">Certification</dt>
        <dd className={director.standing.kind === "pending" ? "font-semibold" : undefined}>
          {describeStanding(director.standing)}
          {suspended && (
            <span className="block text-problem">
              Overdue: under § 718.112(2)(d)5.b. the director is suspended from the board until they file. The app
              doesn&apos;t change anything; the Board may fill the seat in the meantime.
            </span>
          )}
        </dd>
        <dt className="font-semibold">Entry added</dt>
        <dd>
          {formatInstant(director.createdAt, timeZone)} by {director.createdByName}
        </dd>
        {director.departure && (
          <>
            <dt className="font-semibold">Marked no longer serving</dt>
            <dd>
              {formatInstant(director.departure.recordedAt, timeZone)} by {director.departure.recordedByName}
            </dd>
          </>
        )}
      </dl>
      {condominium ? (
        <p className="mt-4 max-w-prose text-muted-foreground">
          A condominium director submits both a written certification and the education certificate of a 4-hour course,
          within 1 year before or 90 days after being elected or appointed. The education certificate is valid for 7
          years, and each year after it the director submits a certificate of 1 hour of continuing education on recent
          changes to Chapter 718 (§ 718.112(2)(d)5.b.).
        </p>
      ) : (
        <p className="mt-4 max-w-prose text-muted-foreground">
          A director submits the education certificate within 90 days of being elected or appointed; it is valid for up
          to 4 years (§ 720.3033(1)(a)). Annual continuing-education certificates are posted too, as a working reading of
          the statute (L-27).
        </p>
      )}

      <section aria-labelledby="certificates-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="certificates-heading" className="mb-4 text-2xl font-semibold">
          Certificates
        </h2>
        {director.certificates.length === 0 ? (
          <p className="text-muted-foreground">No certificates added.</p>
        ) : (
          <table className="w-full border-collapse text-left">
            <caption className="sr-only">Certificates of {director.directorName}</caption>
            <thead>
              <tr className="border-b-2 border-foreground/60">
                <th scope="col" className="py-2 pr-4">
                  Certificate
                </th>
                <th scope="col" className="py-2 pr-4">
                  {condominium ? "Dated" : "Completed"}
                </th>
                <th scope="col" className="py-2">
                  Owner Area
                </th>
              </tr>
            </thead>
            <tbody>
              {director.certificates.map((certificate) => (
                <tr key={certificate.id} className="border-b border-border align-top">
                  <th scope="row" className="py-2 pr-4 font-normal">
                    <span className="block text-sm text-muted-foreground">{certificateKindLabel(certificate.certificateKind!)}</span>
                    <Link href={`/associations/${associationId}/documents/${certificate.id}`} prefetch={false}>
                      {certificate.title}
                    </Link>
                  </th>
                  <td className="py-2 pr-4">
                    {formatCalendarDate(certificate.documentDate)}
                    {condominium &&
                      certificate.certificateKind !== "continuing_education" &&
                      !countsForTakingOffice(certificate.documentDate, director.tookOfficeOn) && (
                        <span className="block text-sm font-semibold text-problem">
                          More than 1 year before the director took office, so it doesn&apos;t count toward their
                          certification (§ 718.112(2)(d)5.b.). It is kept here.
                        </span>
                      )}
                  </td>
                  <td className="py-2">
                    {certificate.ownerArea.kind === "shown"
                      ? `Published ${formatInstant(certificate.ownerArea.publishedAt, timeZone)}`
                      : certificate.ownerArea.kind === "director_left"
                        ? "Left the Owner Area"
                        : certificate.ownerArea.kind === "removed"
                          ? "Removed"
                          : "Not published"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {serving && (
        <>
          <section aria-labelledby="certificate-heading" className="mt-12 border-t border-border pt-8">
            <h2 id="certificate-heading" className="mb-2 text-2xl font-semibold">
              Add certificate
            </h2>
            <p className="mb-6 max-w-prose text-muted-foreground">
              A renewed education certificate is added as a new certificate; use Replace on a certificate only to
              correct its file.
            </p>
            <AddCertificateForm
              associationId={associationId}
              directorEntryId={director.id}
              directorName={director.directorName}
              chapter={chapter}
            />
          </section>

          <section aria-labelledby="left-heading" className="mt-12 border-t border-border pt-8">
            <h2 id="left-heading" className="mb-2 text-2xl font-semibold">
              Mark no longer serving
            </h2>
            <p className="mb-6 max-w-prose text-muted-foreground">
              When the director leaves the Board. Their certificates leave the Owner Area and stay here. If they serve
              again later, add a new entry.
            </p>
            <DirectorLeftForm associationId={associationId} directorEntryId={director.id} />
          </section>
        </>
      )}
    </main>
  );
}
