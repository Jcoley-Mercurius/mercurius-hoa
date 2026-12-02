import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { formatInstant } from "@/lib/format";
import { MEETING_TYPE_NAMES, meetingWhen } from "@/lib/meetings";
import { localInstant } from "@/server/clock/calendar";
import { noticeDeadline } from "@/server/notices/deadline";
import { getNotice } from "@/server/notices/queries";
import { peopleServices } from "@/server/people/runtime";
import { requireManagerOf } from "../../../../session";
import { AgendaEditor, MeetingForm, PublishForm } from "../forms";

type Props = { params: Promise<{ associationId: string; noticeId: string }> };

export const metadata: Metadata = { title: "Board Meeting Notice" };

/** One Notice: its calculated deadline, the draft's details and agenda, and Publish (D-075, D-077). */
export default async function NoticePage({ params }: Props) {
  const { associationId, noticeId } = await params;
  await requireManagerOf(associationId);
  const { database, clock } = peopleServices();
  const notice = await getNotice(database, associationId, noticeId);
  if (!notice) notFound();

  const { timeZone, published } = notice;
  const now = clock.now();
  const { websiteDeadline, late } = noticeDeadline({
    meetingType: "board_meeting",
    startsAt: localInstant(notice.meetingDate, notice.startTime, timeZone),
    timeZone,
    settings: notice.settings,
    publishAt: now,
  });
  const at = (instant: Date) => formatInstant(instant, timeZone);
  const title = `${MEETING_TYPE_NAMES[notice.meetingType]} Notice`;

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <p>
        <Link href={`/associations/${associationId}/notices`} prefetch={false}>
          All Notices
        </Link>
      </p>
      <h1 className="mt-4 text-3xl font-semibold">{title}</h1>
      <p className="mt-2 text-xl">{meetingWhen(notice)}</p>
      <p className="mt-4 inline-block rounded-md border-2 border-border px-3 py-1 font-semibold">
        {published ? `Published ${at(published.publishedAt)}` : "Draft: not on the Public Site"}
      </p>

      <Section id="deadline" title="Calculated deadline (working reading)">
        <p className="text-xl font-semibold">{at(published?.websiteDeadline ?? websiteDeadline)}</p>
        <p className="mt-2 max-w-prose">
          48 hours before the meeting starts, counted by clock time in the Association&apos;s time zone. The app works
          this out as a working reading; confirm it against your bylaws&apos; notice period.
          {notice.settings.boardMeetingBylawsOwnRule &&
            " The Association record says the bylaws set their own Board Meeting notice rule."}
        </p>
        {published?.late && published.websiteDeadline && (
          <p className="mt-4 max-w-prose rounded-md bg-notice p-4 text-notice-foreground">
            <strong>Published late.</strong> The calculated deadline was {at(published.websiteDeadline)}, and the Notice
            was published {at(published.publishedAt)}, after the late warning was acknowledged. This warning stays here
            and never appears on the Notices Page.
          </p>
        )}
        {!published && late && (
          <p className="mt-4 max-w-prose rounded-md bg-notice p-4 text-notice-foreground">
            <strong>Publishing now would be late.</strong> You can still publish it; you&apos;ll be asked to acknowledge
            the warning.
          </p>
        )}
      </Section>

      {published ? (
        <>
          <Section id="publication" title="Publication">
            <dl className="grid max-w-2xl grid-cols-[auto_1fr] gap-x-6 gap-y-2">
              <dt className="font-semibold">Published</dt>
              <dd>{at(published.publishedAt)}</dd>
              <dt className="font-semibold">Published by</dt>
              <dd>{published.publisher.name}</dd>
              <dt className="font-semibold">Authorising director</dt>
              <dd>{published.authorisingDirector}</dd>
            </dl>
            <p className="mt-4 max-w-prose text-muted-foreground">
              Who published it and the authorising director are recorded here only; the Notices Page never shows them.
            </p>
          </Section>
          <Section id="meeting" title="Meeting">
            <dl className="grid max-w-2xl grid-cols-[auto_1fr] gap-x-6 gap-y-2">
              <dt className="font-semibold">Place</dt>
              <dd className="whitespace-pre-line">{notice.place}</dd>
              {notice.remoteJoining && (
                <>
                  <dt className="font-semibold">Joining remotely</dt>
                  <dd className="whitespace-pre-line">{notice.remoteJoining}</dd>
                </>
              )}
              {notice.otherInformation && (
                <>
                  <dt className="font-semibold">Other information</dt>
                  <dd className="whitespace-pre-line">{notice.otherInformation}</dd>
                </>
              )}
            </dl>
          </Section>
          <Section id="agenda" title="Agenda">
            <ol className="list-decimal space-y-2 pl-6">
              {notice.agenda.map((item) => (
                <li key={item.id}>
                  <span className="font-semibold">{item.title}</span>
                  {item.description && <p className="whitespace-pre-line">{item.description}</p>}
                </li>
              ))}
            </ol>
          </Section>
        </>
      ) : (
        <>
          <Section id="meeting" title="Meeting">
            <MeetingForm
              associationId={associationId}
              noticeId={noticeId}
              meeting={{
                meetingDate: notice.meetingDate,
                startTime: notice.startTime,
                place: notice.place,
                remoteJoining: notice.remoteJoining,
                otherInformation: notice.otherInformation,
                authorisingDirector: notice.authorisingDirector,
              }}
            />
          </Section>
          <Section id="agenda" title="Agenda">
            <AgendaEditor associationId={associationId} noticeId={noticeId} items={notice.agenda} />
          </Section>
          <Section id="publish" title="Publish">
            {notice.siteStatus === "live" ? (
              <PublishForm
                associationId={associationId}
                noticeId={noticeId}
                lateDeadline={late ? at(websiteDeadline) : null}
                authorisingDirector={notice.authorisingDirector}
              />
            ) : (
              <p className="max-w-prose rounded-md border-2 border-border p-4">
                {notice.siteStatus === "offline"
                  ? "The Public Site is offline, so this Notice can't be published until it is live again."
                  : "The Public Site hasn't launched yet, so this Notice can't be published until it has."}{" "}
                You can keep editing the draft.
              </p>
            )}
          </Section>
        </>
      )}
    </main>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={`${id}-heading`} className="mt-12 border-t border-border pt-8">
      <h2 id={`${id}-heading`} className="mb-4 text-2xl font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}
