import type { Metadata } from "next";
import Link from "next/link";

import { formatCalendarDate, formatFileSize } from "@/lib/format";
import { meetingName, meetingWhen } from "@/lib/meetings";
import { ownerMeetingDocuments } from "@/server/owner-area/meeting-documents";
import { ownerAreaServices } from "@/server/people/runtime";
import { publicSite } from "../../load";
import { NoAccess, OwnerAreaFrame } from "../../owner-area-frame";
import { requireVisitor } from "../../owner-session";

export const metadata: Metadata = { title: "Meeting documents" };

type Props = { params: Promise<{ subdomain: string }> };

/**
 * Meeting documents (D-014, D-080; § 720.303(4)(b)1.l–m): the documents posted
 * for each meeting on the Notices Page, under the Agenda Item they belong to,
 * each with "Posted <date>" or "Updated <date>" and a download. They stay as long
 * as the meeting's Notice: 12 months after the meeting, or until the meeting
 * date if it was withdrawn. Never who published or authorised one.
 */
export default async function MeetingDocumentsPage({ params }: Props) {
  const { subdomain } = await params;
  const site = await publicSite(subdomain);
  const visitor = await requireVisitor(site, "/owner-area/meetings");
  if (visitor.kind === "no-access") return <NoAccess site={site} suspended={visitor.suspended} />;
  const { database, clock } = ownerAreaServices();
  const meetings = await ownerMeetingDocuments(database, site.associationId, clock.now());

  return (
    <OwnerAreaFrame subdomain={subdomain} site={site} visitor={visitor} current="/owner-area/meetings">
      <h1 className="text-3xl font-semibold">Meeting documents</h1>
      <p className="mt-4 max-w-prose">
        Documents posted for the meetings on the <Link href="/notices">Notices page</Link>, listed under the agenda item
        they belong to. They stay here for 12 months after the meeting.
      </p>

      {meetings.length === 0 ? (
        <p className="mt-8">No meeting documents are posted.</p>
      ) : (
        meetings.map((meeting) => {
          const headingId = `meeting-${meeting.noticeId}`;
          return (
            <article
              key={meeting.noticeId}
              id={headingId}
              aria-labelledby={`${headingId}-heading`}
              className="mt-8 rounded-lg border-2 border-border p-6"
            >
              <h2 id={`${headingId}-heading`} className="text-xl font-semibold">
                {meetingName(meeting, site.words)}: {meetingWhen(meeting)}
              </h2>
              {meeting.withdrawn && (
                <p className="mt-2 font-semibold">This meeting&apos;s Notice was withdrawn. See the Notices page.</p>
              )}
              <ol className="mt-4 space-y-4">
                {meeting.items.map((item) => (
                  <li key={item.agendaItemId}>
                    <h3 className="font-semibold">
                      Item {item.position}: {item.title}
                    </h3>
                    <ul className="mt-2 space-y-2 pl-4">
                      {item.documents.map((document) => (
                        <li key={document.documentVersionId}>
                          <a href={`/owner-area/meetings/${document.documentVersionId}`} className="font-semibold">
                            {document.title}
                          </a>{" "}
                          (PDF, {formatFileSize(document.sizeBytes)})
                          <p className="text-muted-foreground">
                            {document.updated ? "Updated" : "Posted"} {formatCalendarDate(document.postedOn)}.
                          </p>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ol>
            </article>
          );
        })
      )}
    </OwnerAreaFrame>
  );
}
