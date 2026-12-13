import { AgendaStatements } from "@/components/agenda-statements";
import { formatCalendarDate, formatInstant } from "@/lib/format";
import { meetingName, meetingWhen } from "@/lib/meetings";
import { localDate } from "@/server/clock/calendar";
import type { Words } from "@/lib/words";
import type { PublicNoticeVersion, ShownNotice } from "@/server/site/public-site";

/**
 * One Notice as owners and the public read it: the meeting, its agenda, when it
 * was published and corrected, every earlier version, any withdrawal with its
 * reason, and related Notices. Never who published, authorised or withdrew it
 * (D-010, D-011, D-075, D-081), nor an emergency's reason (D-078).
 */
export function PublicNoticeArticle({ notice, timeZone, words }: { notice: ShownNotice; timeZone: string; words: Words }) {
  const headingId = `notice-${notice.noticeId}`;
  const corrected = notice.previousVersions.length > 0;
  return (
    <article aria-labelledby={headingId} className="mt-6 rounded-lg border-2 border-border p-6">
      <h3 id={headingId} className="text-xl font-semibold">
        {meetingName(notice, words)}: {meetingWhen(notice)}
      </h3>
      {notice.withdrawal && (
        <p className="mt-3 rounded-md bg-notice p-4 text-notice-foreground">
          <strong>Withdrawn {formatCalendarDate(localDate(notice.withdrawal.withdrawnAt, timeZone))}:</strong>{" "}
          <span className="whitespace-pre-line">{notice.withdrawal.reason}</span>
        </p>
      )}
      {corrected && <p className="mt-2 font-semibold">Corrected {formatInstant(notice.publishedAt, timeZone)}</p>}
      {notice.adjournedFrom && (
        <p className="mt-3">
          This meeting continues the{" "}
          <a href={`#notice-${notice.adjournedFrom.noticeId}`}>
            {meetingName(notice.adjournedFrom, words)} of {meetingWhen(notice.adjournedFrom)}
          </a>
          , which was adjourned.
        </p>
      )}

      <VersionBody version={notice} noticeId={notice.noticeId} level={4} words={words} />

      {notice.related.length > 0 && (
        <>
          <h4 className="mt-5 text-lg font-semibold">Related notices</h4>
          <ul className="mt-2 list-disc space-y-1 pl-6">
            {notice.related.map((related) => (
              <li key={related.noticeId}>
                <a href={`#notice-${related.noticeId}`}>
                  {meetingName(related, words)}: {meetingWhen(related)}
                </a>
              </li>
            ))}
          </ul>
        </>
      )}

      <p className="mt-5 text-muted-foreground">
        {corrected ? "First published" : "Published"} {formatInstant(notice.firstPublishedAt, timeZone)}
      </p>

      {corrected && (
        <details className="mt-3">
          <summary className="cursor-pointer underline underline-offset-4">
            Previous versions<span className="sr-only"> of this notice</span>
          </summary>
          <ol className="mt-3 space-y-4">
            {notice.previousVersions.map((version) => (
              <li key={version.version} className="rounded-md border-2 border-border p-4">
                <h4 className="text-lg font-semibold">
                  Version {version.version}, published {formatInstant(version.publishedAt, timeZone)}
                </h4>
                <p className="mt-1">
                  {meetingName(version, words)}: {meetingWhen(version)}
                </p>
                <VersionBody version={version} noticeId={notice.noticeId} level={5} words={words} />
              </li>
            ))}
          </ol>
        </details>
      )}
    </article>
  );
}

/**
 * What one version says: place, joining details, a special meeting's purposes,
 * agenda and other information. An item with documents posted says so, linking
 * into the Owner Area.
 */
function VersionBody({
  version,
  noticeId,
  level,
  words,
}: {
  version: PublicNoticeVersion;
  noticeId: string;
  level: 4 | 5;
  words: Words;
}) {
  const Heading = level === 4 ? "h4" : "h5";
  const headingClass = level === 4 ? "mt-5 text-lg font-semibold" : "mt-4 font-semibold";
  return (
    <>
      {version.videoConference && <p className="mt-3 font-semibold">This meeting will be held by video conference.</p>}
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        <dt className="font-semibold">{version.videoConference ? "Attend in person at" : "Place"}</dt>
        <dd className="whitespace-pre-line">{version.place}</dd>
        {version.videoConference && version.meetingLink && (
          <>
            <dt className="font-semibold">Join by video</dt>
            <dd className="break-all">
              <a href={version.meetingLink} className="underline" rel="noopener noreferrer">
                {version.meetingLink}
              </a>
            </dd>
          </>
        )}
        {version.videoConference && version.conferencePhone && (
          <>
            <dt className="font-semibold">Join by telephone</dt>
            <dd>{version.conferencePhone}</dd>
          </>
        )}
        {version.remoteJoining && (
          <>
            <dt className="font-semibold">Joining remotely</dt>
            <dd className="whitespace-pre-line">{version.remoteJoining}</dd>
          </>
        )}
      </dl>
      {version.announcedBeforeAdjournment && (
        <p className="mt-3">
          The date, time and place of this adjourned meeting were announced before the meeting adjourned.
        </p>
      )}

      {version.purposes && (
        <>
          <Heading className={headingClass}>Purposes of the special meeting</Heading>
          <p className="mt-2 whitespace-pre-line">{version.purposes}</p>
        </>
      )}

      <Heading className={headingClass}>Agenda</Heading>
      <ol className="mt-2 list-decimal space-y-2 pl-6">
        {version.agenda.map((item) => (
          <li key={item.position}>
            <span className="font-semibold">{item.title}</span>
            {item.description && <p className="whitespace-pre-line">{item.description}</p>}
            <AgendaStatements item={item} words={words} />
            {item.documentsPosted && (
              // The documents are in the Owner Area, behind a login (D-014).
              <p className="mt-1">
                <strong>Documents:</strong>{" "}
                <a href={`/owner-area/meetings#meeting-${noticeId}`}>
                  sign in to view<span className="sr-only"> the documents for “{item.title}”</span>
                </a>
              </p>
            )}
          </li>
        ))}
      </ol>

      {version.otherInformation && (
        <>
          <Heading className={headingClass}>Other information</Heading>
          <p className="mt-2 whitespace-pre-line">{version.otherInformation}</p>
        </>
      )}
    </>
  );
}
