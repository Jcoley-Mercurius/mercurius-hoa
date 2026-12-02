import { formatInstant } from "@/lib/format";
import { MEETING_TYPE_NAMES, meetingWhen } from "@/lib/meetings";
import type { PublicNotice } from "@/server/site/public-site";

/**
 * One Notice as owners and the public read it: the meeting, its agenda and when
 * it was published. Never who published it or authorised it (D-010, D-081).
 */
export function PublicNoticeArticle({ notice, timeZone }: { notice: PublicNotice; timeZone: string }) {
  const headingId = `notice-${notice.noticeId}`;
  return (
    <article aria-labelledby={headingId} className="mt-6 rounded-lg border-2 border-border p-6">
      <h3 id={headingId} className="text-xl font-semibold">
        {MEETING_TYPE_NAMES[notice.meetingType]}: {meetingWhen(notice)}
      </h3>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        <dt className="font-semibold">Place</dt>
        <dd className="whitespace-pre-line">{notice.place}</dd>
        {notice.remoteJoining && (
          <>
            <dt className="font-semibold">Joining remotely</dt>
            <dd className="whitespace-pre-line">{notice.remoteJoining}</dd>
          </>
        )}
      </dl>

      <h4 className="mt-5 text-lg font-semibold">Agenda</h4>
      <ol className="mt-2 list-decimal space-y-2 pl-6">
        {notice.agenda.map((item) => (
          <li key={item.position}>
            <span className="font-semibold">{item.title}</span>
            {item.description && <p className="whitespace-pre-line">{item.description}</p>}
          </li>
        ))}
      </ol>

      {notice.otherInformation && (
        <>
          <h4 className="mt-5 text-lg font-semibold">Other information</h4>
          <p className="mt-2 whitespace-pre-line">{notice.otherInformation}</p>
        </>
      )}

      <p className="mt-5 text-muted-foreground">Published {formatInstant(notice.publishedAt, timeZone)}</p>
    </article>
  );
}
