import type { Metadata } from "next";
import Link from "next/link";

import { formatInstant } from "@/lib/format";
import { meetingName, meetingWhen } from "@/lib/meetings";
import { getAssociationRecord } from "@/server/associations/queries";
import { postedOnPreviousWebsiteInTime } from "@/server/notices/deadline";
import { listNotices } from "@/server/notices/queries";
import { peopleServices } from "@/server/people/runtime";
import { requireManagerOf, wordsOf } from "../../../session";
import { NewNoticeForm } from "./forms";

type Props = { params: Promise<{ associationId: string }> };

export const metadata: Metadata = { title: "Notices" };

/** Every Notice, drafts and published, with a form to start a Board Meeting or Members' Meeting Notice (D-075). */
export default async function NoticesPage({ params }: Props) {
  const { associationId } = await params;
  await requireManagerOf(associationId);
  const words = await wordsOf(associationId);
  const { database } = peopleServices();
  const [notices, record] = await Promise.all([
    listNotices(database, associationId),
    getAssociationRecord(database, associationId),
  ]);
  const timeZone = record?.timeZone ?? "America/New_York";

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <h1 className="text-3xl font-semibold">Notices</h1>
      <p className="mt-4 max-w-prose">
        A Notice stays a draft here until you publish it. Publishing puts it on the Notices Page of the Public Site;
        after that, any change is published as a correction.
      </p>

      <section aria-labelledby="list-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="list-heading" className="mb-4 text-2xl font-semibold">
          All Notices
        </h2>
        {notices.length === 0 ? (
          <p>No Notices yet.</p>
        ) : (
          <table className="w-full border-collapse text-left">
            <caption className="sr-only">Notices, latest meeting first</caption>
            <thead>
              <tr className="border-b-2 border-foreground/60">
                <th scope="col" className="py-2 pr-4">Meeting</th>
                <th scope="col" className="py-2 pr-4">Place</th>
                <th scope="col" className="py-2">Status</th>
              </tr>
            </thead>
            <tbody>
              {notices.map((notice) => (
                <tr key={notice.id} className="border-b border-border align-top">
                  <th scope="row" className="py-3 pr-4 font-normal">
                    <Link href={`/associations/${associationId}/notices/${notice.id}`} prefetch={false}>
                      {meetingName(notice, words)}: {meetingWhen(notice)}
                    </Link>
                  </th>
                  <td className="py-3 pr-4 whitespace-pre-line">{notice.place}</td>
                  <td className="py-3">
                    {notice.published ? (
                      <>
                        Published {formatInstant(notice.firstPublishedAt!, timeZone)}
                        {notice.published.version > 1 && (
                          <span className="block">Corrected {formatInstant(notice.published.publishedAt, timeZone)}</span>
                        )}
                        {notice.published.late && <span className="block font-semibold">Published late</span>}
                        {notice.published.late &&
                          postedOnPreviousWebsiteInTime(
                            notice.firstPostedOnPreviousWebsite,
                            notice.published.websiteDeadline,
                          ) && (
                          <span className="block">Noticed earlier on the previous website</span>
                        )}
                        {notice.withdrawal && (
                          <span className="block font-semibold">
                            Withdrawn {formatInstant(notice.withdrawal.withdrawnAt, timeZone)}
                          </span>
                        )}
                        {notice.unpublishedChanges.length > 0 && (
                          <span className="block font-semibold">Unpublished changes</span>
                        )}
                      </>
                    ) : (
                      <span className="font-semibold">Draft</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section aria-labelledby="new-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="new-heading" className="mb-4 text-2xl font-semibold">
          New Notice
        </h2>
        <p className="mb-6 max-w-prose">
          Start with the meeting, its date, time and place. You add the agenda and the rest on the next screen.
        </p>
        <NewNoticeForm
          associationId={associationId}
          originals={notices
            .filter((notice) => notice.meetingType === "members_meeting")
            .map((notice) => ({ value: notice.id, label: `${meetingName(notice, words)}: ${meetingWhen(notice)}` }))}
          words={words}
        />
      </section>
    </main>
  );
}
