import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AgendaStatements } from "@/components/agenda-statements";
import { ownerContactsLaw } from "@/lib/association-documents";
import { formatCalendarDate, formatFileSize, formatInstant } from "@/lib/format";
import { listParts, meetingName, meetingTypeName, meetingWhen } from "@/lib/meetings";
import type { Words } from "@/lib/words";
import { listBidRequests } from "@/server/bid-requests/queries";
import { listBoardPacketVersions, type BoardPacketVersionView } from "@/server/board-packets/queries";
import { shareLinkExpiryLabel } from "@/server/board-packets/share-link";
import { localDate, localInstant } from "@/server/clock/calendar";
import { postedOnPreviousWebsiteInTime, type FourteenDayRule } from "@/server/notices/deadline";
import type { NoticeDuty } from "@/server/notices/duties";
import {
  getDutyChecklist,
  getNotice,
  listNotices,
  postedDocumentDeadline,
  workingDeadline,
  type DutyChecklist,
  type NoticeContent,
} from "@/server/notices/queries";
import { CheckboxField, SubmitButton } from "@/components/form";
import { peopleServices } from "@/server/people/runtime";
import { listReminders } from "@/server/reminders/queries";
import { remindersOn } from "@/server/reminders/reminders";
import { chapterOf, requireManagerOf, wordsOf } from "../../../../session";
import { RecordReminders } from "../../reminders";
import {
  AffidavitForm,
  AgendaEditor,
  CreateShareLinkForm,
  DiscardChangesForm,
  MeetingForm,
  NoticeDutyNotDoneForm,
  ProduceBoardPacketForm,
  PreviousWebsitePostingForm,
  PublishForm,
  RecordingForm,
  RelatedNoticeForm,
  TickNoticeDutyForm,
  TurnOffShareLinkForm,
  WithdrawForm,
} from "../forms";

type Props = { params: Promise<{ associationId: string; noticeId: string }> };

export const metadata: Metadata = { title: "Notice" };

/**
 * One Notice (D-075 to D-081): its calculated deadlines, and then by state: a
 * draft's details, agenda and Publish; a published Notice's versions, the
 * correction being prepared and Withdraw; a withdrawn Notice's reason. Each
 * Agenda Item's documents show where they go and are posted from here (D-080).
 * A Members' Meeting also has its delivery deadline (L-12) and the slot for its
 * signed notice affidavit (L-15). A meeting already noticed on the previous
 * website may record when it was first posted there; the late check then shows
 * "Noticed earlier on the previous website" in place of the late warning (D-144).
 */
export default async function NoticePage({ params }: Props) {
  const { associationId, noticeId } = await params;
  await requireManagerOf(associationId);
  const words = await wordsOf(associationId);
  const condominium = words.chapter === "718";
  const { database, clock } = peopleServices();
  const [notice, notices, bidRequests, packets, checklist, reminders] = await Promise.all([
    getNotice(database, associationId, noticeId),
    listNotices(database, associationId),
    listBidRequests(database, associationId),
    listBoardPacketVersions(database, associationId, noticeId, clock.now()),
    getDutyChecklist(database, associationId, noticeId, clock.now()),
    listReminders(database, associationId, clock.now()),
  ]);
  if (!notice) notFound();

  const { timeZone, published, withdrawal, versions, unpublishedChanges } = notice;
  const current = versions.at(-1)?.content ?? null;
  const now = clock.now();
  const at = (instant: Date) => formatInstant(instant, timeZone);
  const title = `${meetingTypeName(notice.meetingType, words)} Notice`;

  // The working copy's deadline: the one a Publish or correction would be checked against now.
  const deadline = workingDeadline(notice, now);
  const { period, websiteDeadline, lateWarning, noticedEarlier, setBy } = deadline;
  const firstPosted = notice.firstPostedOnPreviousWebsite;
  const members = notice.meetingType === "members_meeting";
  const correcting = published !== null && withdrawal === null && unpublishedChanges.length > 0;
  const shownDeadline = published && !correcting ? published.websiteDeadline : websiteDeadline;

  const noticeLabel = (id: string | null) => {
    const other = notices.find((n) => n.id === id);
    return other && `${meetingName(other, words)}: ${meetingWhen(other)}`;
  };
  const relatedOptions = notices
    .filter((other) => other.id !== noticeId)
    .map((other) => ({ value: other.id, label: noticeLabel(other.id)! }));
  // The Members' Meetings an adjourned one may continue (D-077).
  const originals = relatedOptions.filter(
    (option) => notices.find((other) => other.id === option.value)?.meetingType === "members_meeting",
  );
  // A posted document's deadline if it were Published now (D-080).
  const documentDeadline = postedDocumentDeadline(notice, now);
  const meetingStarted =
    current !== null && localInstant(current.meetingDate, current.startTime, timeZone).getTime() <= now.getTime();

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <p>
        <Link href={`/associations/${associationId}/notices`} prefetch={false}>
          All Notices
        </Link>
      </p>
      <h1 className="mt-4 text-3xl font-semibold">{title}</h1>
      <p className="mt-2 text-xl">
        {members && `${meetingName(current ?? notice, words)}: `}
        {meetingWhen(current ?? notice)}
      </p>
      <RecordReminders
        associationId={associationId}
        reminders={remindersOn(reminders, { kind: "notice", id: noticeId })}
        timeZone={timeZone}
      />
      <ul aria-label="Status" className="mt-4 flex flex-wrap gap-3">
        {notice.meetingKind === "emergency" && <Badge>Emergency meeting</Badge>}
        {!published && <Badge>Draft: not on the Public Site</Badge>}
        {notice.firstPublishedAt && <Badge>Published {at(notice.firstPublishedAt)}</Badge>}
        {published && published.version > 1 && <Badge>Corrected {at(published.publishedAt)}</Badge>}
        {withdrawal && <Badge>Withdrawn {at(withdrawal.withdrawnAt)}</Badge>}
        {correcting && <Badge>Unpublished changes</Badge>}
      </ul>

      {withdrawal && (
        <Section id="withdrawn" title="Withdrawn">
          <dl className="grid max-w-2xl grid-cols-[auto_1fr] gap-x-6 gap-y-2">
            <dt className="font-semibold">Withdrawn</dt>
            <dd>{at(withdrawal.withdrawnAt)}</dd>
            <dt className="font-semibold">Withdrawn by</dt>
            <dd>{withdrawal.withdrawnBy.name}</dd>
            <dt className="font-semibold">Reason</dt>
            <dd className="whitespace-pre-line">{withdrawal.reason}</dd>
          </dl>
          <p className="mt-4 max-w-prose">
            The Notices Page shows it marked withdrawn, with the date and reason, until the meeting date; then it leaves
            the Public Site. It stays here, and can no longer be corrected.
          </p>
        </Section>
      )}

      <Section id="deadline" title={members && deadline.deliveryDeadline ? "Calculated deadlines (working reading)" : "Calculated deadline (working reading)"}>
        {period === null && deadline.none === "emergency" ? (
          <>
            <p className="text-xl font-semibold">No deadline: emergency meeting</p>
            <p className="mt-2 max-w-prose">
              Notice periods apply “except in an emergency” ({condominium ? "§ 718.112(2)(c)1." : "§ 720.303(2)(c)1"}),
              so there is no calculated deadline and
              no late warning. The reason is kept here and never shown on the Notices Page.
              {correcting && " A correction is checked against the meeting as corrected, at the time it is published."}
            </p>
            {notice.emergencyReason && (
              <dl className="mt-4 grid max-w-2xl grid-cols-[auto_1fr] gap-x-6 gap-y-2">
                <dt className="font-semibold">Reason</dt>
                <dd className="whitespace-pre-line">{notice.emergencyReason}</dd>
              </dl>
            )}
          </>
        ) : period === null ? (
          <>
            <p className="text-xl font-semibold">No deadline: announced before adjournment</p>
            <p className="mt-2 max-w-prose">
              The new date, time and place were announced before the meeting adjourned, so no further notice is needed
              ({condominium ? "a working reading, L-46" : "§ 720.306(7)"}). Publishing this Notice is optional, and it has
              no deadline or late warning. Confirm this against your bylaws.
            </p>
          </>
        ) : members ? (
          <>
            <dl className="grid max-w-3xl grid-cols-[auto_1fr] gap-x-6 gap-y-3">
              <dt className="font-semibold">On the website</dt>
              <dd>
                {shownDeadline && <span className="text-xl font-semibold">{at(shownDeadline)}</span>}
                <span className="mt-1 block max-w-prose">
                  {condominium
                    ? "14 days before the meeting starts (§ 718.111(12)(g)2.m)."
                    : notice.meetingKind === "adjourned"
                      ? "48 hours before the adjourned meeting starts: § 720.306(7) points an adjourned meeting's notice to the Board Meeting rules (§ 720.303(2))."
                      : "14 days before the meeting starts (§ 720.303(4)(b)1.l)."}
                </span>
              </dd>
              {deadline.deliveryDeadline && (
                <>
                  <dt className="font-semibold">Delivered to owners</dt>
                  <dd>
                    <span className="text-xl font-semibold">{at(deadline.deliveryDeadline)}</span>
                    <span className="mt-1 block max-w-prose">
                      {condominium ? (
                        <>
                          {notice.meetingKind === "annual"
                            ? "14 days before the meeting starts (§ 718.112(2)(d)4.)."
                            : `${notice.settings.membersMeetingNoticeDays} days before the meeting starts: the bylaws' timeframe on the Association record, 14 days if they are silent (§ 718.112(2)(d)4.).`}{" "}
                          Mail, hand deliver or e-mail the notice, with its agenda, to every Unit Owner, and post it on
                          the condominium property. Publishing here doesn&apos;t do that.
                        </>
                      ) : (
                        <>
                          {notice.settings.membersMeetingNoticeDays} days before the meeting starts, the notice period on
                          the Association record (§ 720.306(5), L-12). Give actual notice by mail, delivery or e-mail to
                          owners who consented in writing. Publishing here doesn&apos;t do that (L-14).
                        </>
                      )}
                    </span>
                  </dd>
                </>
              )}
            </dl>
            <p className="mt-4 max-w-prose">
              Both are counted by clock time in the Association&apos;s time zone. The app works them out as a working
              reading; confirm them against your bylaws&apos; notice period.
              {correcting && " A correction is checked against the meeting as corrected, at the time it is published."}
            </p>
            {deadline.mayNeedFourteenDays && (!published || correcting) && (
              <p className="mt-4 max-w-prose rounded-md border-2 border-border p-4">
                <strong>Note:</strong> publishing now is under 14 days before the meeting. The 14 days of §
                720.303(4)(b)1.l may also apply to an adjourned meeting; that question is unresolved (L-13).
              </p>
            )}
          </>
        ) : (
          <>
            {shownDeadline && <p className="text-xl font-semibold">{at(shownDeadline)}</p>}
            <p className="mt-2 max-w-prose">
              {period} before the meeting starts, counted by clock time in the Association&apos;s time zone.
              {setBy.length > 0 &&
                ` 14 days because the agenda has ${listRules(setBy, words)} (${
                  condominium ? "§ 718.112(2)(c)1., (2)(e)1." : "§ 720.303(2)(c)2, (2)(d)"
                }).`}{" "}
              The app works this out as a working reading; confirm it against your bylaws&apos; notice period.
              {correcting && " A correction is checked against the meeting as corrected, at the time it is published."}
              {!condominium &&
                notice.settings.boardMeetingBylawsOwnRule &&
                " The Association record says the bylaws set their own Board Meeting notice rule."}
            </p>
          </>
        )}
        {versions
          .filter((version) => version.late && version.websiteDeadline)
          .map((version) =>
            postedOnPreviousWebsiteInTime(firstPosted, version.websiteDeadline) ? (
              <p key={version.version} className="mt-4 max-w-prose rounded-md border-2 border-border p-4">
                <strong>Noticed earlier on the previous website.</strong>{" "}
                {version.version === 1 ? "It was published here" : `Version ${version.version} was published here`}{" "}
                {at(version.publishedAt)}, after the calculated deadline of {at(version.websiteDeadline!)}, and was first
                posted on the previous website {at(firstPosted!)}. The Notices Page shows only the publish time here.
              </p>
            ) : (
              <p key={version.version} className="mt-4 max-w-prose rounded-md bg-notice p-4 text-notice-foreground">
                <strong>{version.version === 1 ? "Published late." : `Version ${version.version} published late.`}</strong>{" "}
                The calculated deadline was {at(version.websiteDeadline!)}, and it was published {at(version.publishedAt)},
                after the late warning was acknowledged.
                {firstPosted && ` It was first posted on the previous website ${at(firstPosted)}, also after the deadline.`}{" "}
                This warning stays here and never appears on the Notices Page.
              </p>
            ),
          )}
        {(!published || correcting) && lateWarning && (
          <p className="mt-4 max-w-prose rounded-md bg-notice p-4 text-notice-foreground">
            <strong>{published ? "Publishing the correction now would be late." : "Publishing now would be late."}</strong>{" "}
            {firstPosted && `First posted on the previous website ${at(firstPosted)}, also after the deadline. `}
            You can still publish it; you&apos;ll be asked to acknowledge the warning.
          </p>
        )}
        {(!published || correcting) && noticedEarlier && firstPosted && (
          <p className="mt-4 max-w-prose rounded-md border-2 border-border p-4">
            <strong>Noticed earlier on the previous website.</strong> Publishing now is after the calculated deadline, and
            the late check records that, but the meeting was first posted on the previous website {at(firstPosted)}.
            The Notices Page shows only the publish time here.
          </p>
        )}
        {(!published || correcting) && notice.ownerQuestionsWarning && (
          <p className="mt-4 max-w-prose rounded-md bg-notice p-4 text-notice-foreground">
            <strong>No Owner questions item this quarter.</strong> No Board Meeting noticed for{" "}
            {notice.ownerQuestionsWarning.name} gives Unit Owners an opportunity to ask questions of the Board. At least
            four times each year the agenda must include one (§ 718.112(2)(c)). Add an Owner questions item, or publish
            as it is: this is a warning only.
          </p>
        )}
      </Section>

      {notice.meetingKind === "annual" && (
        <p className="mt-6 max-w-prose rounded-md border-2 border-border p-4">
          This Notice is the meeting notice only. Election notices and ballots aren&apos;t handled in Mercurius HOA.
        </p>
      )}

      {checklist && (
        <NoticeDuties
          associationId={associationId}
          noticeId={noticeId}
          checklist={checklist}
          noticeKind={notice.meetingKind}
          words={words}
          today={localDate(now, timeZone)}
          at={at}
        />
      )}

      {(members || condominium) && (
        <Section id="affidavit" title="Notice affidavit">
          {condominium ? (
            <p className="max-w-prose">
              When the notice must be mailed or delivered, Chapter 718 requires an affidavit, signed by the person who gave
              it, among the official records (§ 718.112(2)(c)1., (2)(d)4., (2)(e)1.). The notice duties above say whether
              this meeting needs one. Each affidavit uploaded here is Published to the Owner Area under Affidavits
              straight away (§ 718.111(12)(g)2.r).
            </p>
          ) : (
          <p className="max-w-prose">
            {notice.membersMeetingBylawsOwnRule
              ? `The Association record says the bylaws set their own ${words.membersMeeting} notice rule, so § 720.306(5)'s affidavit may not apply (L-15). You can keep one here if it does.`
              : `The bylaws don't set their own ${words.membersMeeting} notice rule, so evidence of the 14-day notice is an affidavit signed by the person who gave it, filed among the official records (§ 720.306(5), L-15). Upload it once it is signed.`}{" "}
            It is an Official Record kept here in the Workspace, and it is never published.
          </p>
          )}
          {notice.affidavits.length === 0 ? (
            <p className="mt-4 max-w-prose font-semibold">
              {notice.membersMeetingBylawsOwnRule && !condominium ? "No affidavit kept." : "No affidavit uploaded yet."}
            </p>
          ) : (
            <ul aria-label="Affidavits" className="mt-4 space-y-2">
              {notice.affidavits.toReversed().map((affidavit, index) => (
                <li key={affidavit.version}>
                  <a href={`/associations/${associationId}/files/${affidavit.fileId}`} className="font-semibold">
                    {affidavit.fileName ?? "Signed affidavit"}
                  </a>{" "}
                  (version {affidavit.version}
                  {index === 0 ? ", current" : ""}): uploaded {at(affidavit.uploadedAt)} by {affidavit.uploader.name}
                  {affidavit.associationDocumentId && (
                    <>
                      {", "}
                      <Link href={`/associations/${associationId}/documents/${affidavit.associationDocumentId}`} prefetch={false}>
                        Published under Affidavits
                      </Link>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
          <div className="mt-6">
            {condominium && !published ? (
              <p className="max-w-prose">Publish the Notice first. Its affidavit is evidence of the notice given.</p>
            ) : (
              <AffidavitForm
                associationId={associationId}
                noticeId={noticeId}
                replacing={notice.affidavits.length > 0}
                condominium={condominium ? { chapter: words.chapter, authorisingDirector: notice.authorisingDirector } : null}
                today={localDate(now, timeZone)}
              />
            )}
          </div>
        </Section>
      )}

      {current?.videoConference && !withdrawal && (
        <Section id="recording" title="Recording">
          <p className="max-w-prose">
            {condominium
              ? "A meeting held by video conference must be recorded, and the recording, or a link to it, posted in the Owner Area within 30 days (§ 718.112(2)(c)1.; § 718.111(12)(g)2.f). It stays there for 12 months from the meeting (a working reading, L-40). It is kept as an official record for at least 1 year after it is posted (§ 718.111(12)(a)6.)."
              : "Publishing the recording of a meeting held by video conference is optional for a Chapter 720 Association. If you do, it goes in the Owner Area under Other documents."}
          </p>
          {notice.recording ? (
            <p className="mt-4 max-w-prose">
              <Link href={`/associations/${associationId}/documents/${notice.recording.documentId}`} prefetch={false}>
                {notice.recording.title}
              </Link>
              {notice.recording.posted
                ? `: in the Owner Area under ${notice.recording.section === "recordings" ? "Meeting recordings" : "Other documents"}. To post another version, open it and use Replace.`
                : ": not in the Owner Area now. Open it to publish a new version."}
            </p>
          ) : !meetingStarted ? (
            <p className="mt-4 max-w-prose">You can publish the recording here once the meeting has started.</p>
          ) : notice.siteStatus !== "live" ? (
            <p className="mt-4 max-w-prose">The Public Site isn&apos;t live, so nothing can be published.</p>
          ) : (
            <div className="mt-6">
              <RecordingForm
                associationId={associationId}
                noticeId={noticeId}
                chapter={words.chapter}
                authorisingDirector={notice.authorisingDirector}
              />
            </div>
          )}
        </Section>
      )}

      <Section id="previous-website" title="Previous website">
        <p className="max-w-prose">
          If this meeting was already noticed on the Association&apos;s previous website, record when it was first posted
          there, with a screenshot or PDF if you have one. The late check still runs on the publish time here; with this
          record, the Workspace notes &ldquo;Noticed earlier on the previous website&rdquo; in place of the late warning.
          The Notices Page shows only the publish time here. The record and its evidence are an Official Record kept here
          in the Workspace, and are never published.
        </p>
        {notice.previousWebsitePostings.length === 0 ? (
          <p className="mt-4 max-w-prose font-semibold">No earlier posting recorded.</p>
        ) : (
          <ul aria-label="Earlier postings on the previous website" className="mt-4 space-y-2">
            {notice.previousWebsitePostings.toReversed().map((posting, index) => (
              <li key={posting.version}>
                <strong>First posted on the previous website on {at(posting.firstPostedAt)}</strong>
                {index === 0 && notice.previousWebsitePostings.length > 1 ? " (current)" : ""}
                {index > 0 ? " (corrected since)" : ""}: recorded {at(posting.recordedAt)} by {posting.recorder.name}.{" "}
                {posting.evidence ? (
                  <a href={`/associations/${associationId}/files/${posting.evidence.fileId}`}>
                    {posting.evidence.fileName ?? "Evidence"}
                  </a>
                ) : (
                  "No evidence kept."
                )}
              </li>
            ))}
          </ul>
        )}
        <div className="mt-6">
          <PreviousWebsitePostingForm
            associationId={associationId}
            noticeId={noticeId}
            correcting={notice.previousWebsitePostings.length > 0}
          />
        </div>
      </Section>

      {!members && (
        <Section id="board-packet" title="Board Packet">
          <p className="max-w-prose">
            One PDF for the directors: the agenda as published, the documents put in the packet, and a section for each
            Bid Request on the agenda with its Bid Comparison and your notes (D-054). Each version is kept unchanged;
            produce a new one after anything changes. It contains Official Records for directors only, and is never
            posted to the Owner Area or the Notices Page. Whether it must be posted with the Notice is an unresolved
            legal question (L-21); until it is resolved, it stays with the directors.
          </p>
          <p className="mt-4 max-w-prose">
            Send a version by downloading its PDF, by a share link, or both (D-055). A share link opens that one version
            with no login, until the day you choose, and counts how often it is opened without recording who.
          </p>
          {withdrawal ? (
            <p className="mt-4 max-w-prose font-semibold">This Notice was withdrawn, so its meeting has no Board Packet.</p>
          ) : !published ? (
            <p className="mt-4 max-w-prose font-semibold">
              Publish the Notice first: the Board Packet prints the agenda as published.
            </p>
          ) : (
            <>
              {packets[0]?.agendaChanged && (
                <p className="mt-4 max-w-prose rounded-md border-2 border-problem bg-problem-background p-4">
                  <strong className="text-problem">
                    {packets[0].sent
                      ? `Agenda changed since version ${packets[0].version} was sent.`
                      : `Agenda changed since version ${packets[0].version} was produced.`}
                  </strong>{" "}
                  Produce version {packets[0].version + 1} so the directors have the agenda as now published.
                </p>
              )}
              <ProduceBoardPacketForm associationId={associationId} noticeId={noticeId} next={(packets[0]?.version ?? 0) + 1} />
            </>
          )}
          {packets.map((packet) => (
            <BoardPacketVersionDetail
              key={packet.id}
              associationId={associationId}
              packet={packet}
              canShare={withdrawal === null}
              at={at}
            />
          ))}
        </Section>
      )}

      {published && current && (
        <>
          <Section id="history" title="Publication history">
            <div role="region" aria-labelledby="history-caption" tabIndex={0} className={SCROLL_BOX}>
              <table className="w-full border-collapse text-left">
                <caption id="history-caption" className="sr-only">Every published version, oldest first</caption>
                <thead>
                  <tr className="border-b-2 border-foreground/60">
                    <th scope="col" className="py-2 pr-4">Version</th>
                    <th scope="col" className="py-2 pr-4">Published</th>
                    <th scope="col" className="py-2 pr-4">Published by</th>
                    <th scope="col" className="py-2 pr-4">Authorising director</th>
                    <th scope="col" className="py-2">Late check</th>
                  </tr>
                </thead>
                <tbody>
                  {versions.map((version) => (
                    <tr key={version.version} className="border-b border-border align-top">
                      <th scope="row" className="py-3 pr-4 font-normal">
                        {version.version === 1 ? "1 (original)" : `${version.version} (correction)`}
                      </th>
                      <td className="py-3 pr-4">{at(version.publishedAt)}</td>
                      <td className="py-3 pr-4">{version.publisher.name}</td>
                      <td className="py-3 pr-4">{version.authorisingDirector}</td>
                      <td className="py-3">
                        {version.late ? <strong>Published late</strong> : "On time"}
                        {version.late && firstPosted && (
                          <span className="block">Noticed earlier on the previous website</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-4 max-w-prose text-muted-foreground">
              The Notices Page shows every version with its publish time. Who published each one, the authorising
              director and the late check are recorded here only.
            </p>
          </Section>

          <Section id="current" title={`As published (version ${published.version})`}>
            <PublishedContent
              content={current}
              relatedLabel={noticeLabel(current.relatedNoticeId) ?? null}
              adjournedFromLabel={noticeLabel(current.adjournedFromNoticeId) ?? null}
              words={words}
            />
          </Section>
        </>
      )}

      {!withdrawal && (
        <>
          {published && (
            <Section id="correct" title="Correct this Notice">
              <p className="max-w-prose">
                A published Notice is never edited in place. Change the meeting, agenda or related Notice below, then
                publish the changes as a correction: a new version with its own publish time and late check. The
                earlier versions stay on the Notices Page.
              </p>
              {correcting ? (
                <>
                  <p className="mt-4 max-w-prose font-semibold">
                    Unpublished changes to the {listParts(unpublishedChanges)}. The Notices Page still shows version{" "}
                    {published.version}.
                  </p>
                  <DiscardChangesForm associationId={associationId} noticeId={noticeId} />
                </>
              ) : (
                <p className="mt-4 max-w-prose">No unpublished changes.</p>
              )}
            </Section>
          )}
          <Section id="meeting" title="Meeting">
            <MeetingForm
              associationId={associationId}
              noticeId={noticeId}
              meetingType={notice.meetingType}
              originals={originals}
              words={words}
              meeting={{
                meetingDate: notice.meetingDate,
                startTime: notice.startTime,
                place: notice.place,
                videoConference: notice.videoConference,
                meetingLink: notice.meetingLink,
                conferencePhone: notice.conferencePhone,
                remoteJoining: notice.remoteJoining,
                otherInformation: notice.otherInformation,
                authorisingDirector: notice.authorisingDirector,
                meetingKind: notice.meetingKind,
                emergencyReason: notice.emergencyReason,
                purposes: notice.purposes,
                adjournedFromNoticeId: notice.adjournedFromNoticeId,
                announcedBeforeAdjournment: notice.announcedBeforeAdjournment,
              }}
            />
          </Section>
          <Section id="agenda" title="Agenda">
            <AgendaEditor
              context={{
                associationId,
                noticeId,
                meetingType: notice.meetingType,
                meetingDate: notice.meetingDate,
                timeZone,
                words,
                chapter: await chapterOf(associationId),
                bidRequests: bidRequests.map(({ id, title, state }) => ({ id, title, state })),
                publishedItemIds: current?.agenda.map((item) => item.id) ?? null,
                siteLive: notice.siteStatus === "live",
                authorisingDirector: notice.authorisingDirector,
                documentDeadline: documentDeadline.websiteDeadline
                  ? { at: at(documentDeadline.websiteDeadline), late: documentDeadline.late }
                  : null,
              }}
              items={notice.agenda}
            />
          </Section>
          <Section id="related" title="Related Notice">
            {relatedOptions.length === 0 ? (
              <p className="max-w-prose">There are no other Notices to link yet.</p>
            ) : (
              <RelatedNoticeForm
                associationId={associationId}
                noticeId={noticeId}
                relatedNoticeId={notice.relatedNoticeId}
                options={relatedOptions}
                words={words}
              />
            )}
          </Section>
          <Section id="publish" title={published ? "Publish correction" : "Publish"}>
            {notice.siteStatus !== "live" ? (
              <p className="max-w-prose rounded-md border-2 border-border p-4">
                {notice.siteStatus === "offline"
                  ? "The Public Site is offline, so nothing can be published until it is live again."
                  : "The Public Site hasn't launched yet, so this Notice can't be published until it has."}{" "}
                You can keep editing.
              </p>
            ) : (
              // Kept mounted once there is nothing left to publish, so its confirmation stays.
              <PublishForm
                associationId={associationId}
                noticeId={noticeId}
                lateDeadline={lateWarning && websiteDeadline ? at(websiteDeadline) : null}
                authorisingDirector={notice.authorisingDirector}
                correction={
                  published
                    ? correcting
                      ? { version: published.version + 1, changes: listParts(unpublishedChanges) }
                      : "nothing to publish"
                    : null
                }
              />
            )}
          </Section>
          {published && (
            <Section id="withdraw" title="Withdraw">
              {meetingStarted ? (
                <p className="max-w-prose">The meeting has started, so this Notice can no longer be withdrawn.</p>
              ) : (
                <>
                  <p className="mb-5 max-w-prose">
                    Withdrawing keeps the Notice on the Notices Page, marked withdrawn with the date and your reason,
                    until the meeting date. It can&apos;t be undone, and a withdrawn Notice can&apos;t be corrected. To
                    move the meeting, correct the date instead.
                  </p>
                  <WithdrawForm associationId={associationId} noticeId={noticeId} />
                </>
              )}
            </Section>
          )}
        </>
      )}
    </main>
  );
}

/** What the current version says, read-only. */
function PublishedContent({
  content,
  relatedLabel,
  adjournedFromLabel,
  words,
}: {
  content: NoticeContent;
  relatedLabel: string | null;
  adjournedFromLabel: string | null;
  words: Words;
}) {
  return (
    <>
      <dl className="grid max-w-2xl grid-cols-[auto_1fr] gap-x-6 gap-y-2">
        <dt className="font-semibold">Meeting</dt>
        <dd>
          {meetingName(content, words)}: {meetingWhen(content)}
        </dd>
        {adjournedFromLabel && (
          <>
            <dt className="font-semibold">Adjourned from</dt>
            <dd>
              {adjournedFromLabel}
              {content.announcedBeforeAdjournment && " (the new meeting was announced before adjournment)"}
            </dd>
          </>
        )}
        <dt className="font-semibold">{content.videoConference ? "Physical address" : "Place"}</dt>
        <dd className="whitespace-pre-line">{content.place}</dd>
        {content.videoConference && (
          <>
            <dt className="font-semibold">Video conference</dt>
            <dd>
              <span className="break-all">{content.meetingLink}</span>
              <br />
              {content.conferencePhone}
            </dd>
          </>
        )}
        {content.purposes && (
          <>
            <dt className="font-semibold">Purposes</dt>
            <dd className="whitespace-pre-line">{content.purposes}</dd>
          </>
        )}
        {content.remoteJoining && (
          <>
            <dt className="font-semibold">Joining remotely</dt>
            <dd className="whitespace-pre-line">{content.remoteJoining}</dd>
          </>
        )}
        {content.otherInformation && (
          <>
            <dt className="font-semibold">Other information</dt>
            <dd className="whitespace-pre-line">{content.otherInformation}</dd>
          </>
        )}
        {relatedLabel && (
          <>
            <dt className="font-semibold">Related Notice</dt>
            <dd>{relatedLabel}</dd>
          </>
        )}
      </dl>
      <h3 className="mt-6 mb-2 text-xl font-semibold">Agenda as published</h3>
      <ol className="list-decimal space-y-2 pl-6">
        {content.agenda.map((item) => (
          <li key={item.id}>
            <span className="font-semibold">{item.title}</span>
            {item.description && <p className="whitespace-pre-line">{item.description}</p>}
            <AgendaStatements item={{ ...item, ownerPetition: item.petitionReceivedOn !== null }} words={words} />
          </li>
        ))}
      </ol>
    </>
  );
}

function ruleName(rule: FourteenDayRule, words: Words): string {
  switch (rule) {
    case "special_assessment":
      return "a special assessment";
    case "parcel_use_rule_change":
      return `a ${words.parcel.toLowerCase()}-use rule change`;
    case "owner_petition":
      return "an owner petition";
    case "proposed_budget":
      return "a proposed annual budget";
  }
}

/** "a special assessment and an owner petition" */
function listRules(rules: FourteenDayRule[], words: Words): string {
  const names = rules.map((rule) => ruleName(rule, words));
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

function Badge({ children }: { children: React.ReactNode }) {
  return <li className="inline-block rounded-md border-2 border-border px-3 py-1 font-semibold">{children}</li>;
}

/**
 * Holds a table wider than a phone's window, so it scrolls and the page doesn't
 * (#226), as the Bid Comparison's does. The room at each side is for the focus
 * outline of a control at the table's edge, and is taken back from the margins
 * so the table stays in line with the page. `relative` holds its text for
 * screen readers, which would otherwise widen the page.
 */
const SCROLL_BOX = "relative -mx-1.5 scroll-px-1.5 overflow-x-auto px-1.5";

/** One Board Packet version: its PDF, how it was sent, and its share links (D-055, D-082). */
function BoardPacketVersionDetail({
  associationId,
  packet,
  canShare,
  at,
}: {
  associationId: string;
  packet: BoardPacketVersionView;
  canShare: boolean;
  at: (instant: Date) => string;
}) {
  const headingId = `board-packet-${packet.version}-heading`;
  const linksId = `board-packet-${packet.version}-links`;
  const sends = [
    ...packet.downloads.map(({ at: when, by }) => ({ when, text: `PDF downloaded by ${by}` })),
    ...packet.shareLinks.map(({ createdAt, createdBy }) => ({ when: createdAt, text: `Share link created by ${createdBy}` })),
  ].sort((a, b) => a.when.getTime() - b.when.getTime());
  return (
    <section aria-labelledby={headingId} className="mt-8 border-t border-border pt-6">
      <h3 id={headingId} className="text-xl font-semibold">
        Version {packet.version}
      </h3>
      <p className="mt-2 max-w-prose">
        Produced {at(packet.producedAt)} by {packet.producedBy}, from Notice version {packet.noticeVersion}.
      </p>
      {packet.agendaChanged && (
        <p className="mt-2 font-semibold text-problem">
          {packet.sent ? "Agenda changed since sent" : "Agenda changed since produced"}
        </p>
      )}
      <form method="post" action={`/associations/${associationId}/board-packets/${packet.id}/download`} className="mt-4">
        <button type="submit" className="font-semibold text-primary underline underline-offset-4">
          Download version {packet.version}
        </button>{" "}
        (PDF, {packet.pageCount} {packet.pageCount === 1 ? "page" : "pages"}, {formatFileSize(packet.sizeBytes)})
      </form>

      <h4 className="mt-6 font-semibold">Sent</h4>
      {sends.length === 0 ? (
        <p className="mt-1">Not sent yet.</p>
      ) : (
        <ul className="mt-1 list-disc pl-6">
          {sends.map((send, index) => (
            <li key={index}>
              {send.text}, {at(send.when)}
            </li>
          ))}
        </ul>
      )}

      {packet.shareLinks.length > 0 && (
        <div role="region" aria-labelledby={linksId} tabIndex={0} className={`mt-6 ${SCROLL_BOX}`}>
          <table className="w-full border-collapse text-left">
            <caption id={linksId} className="mb-2 text-left font-semibold">Share links to version {packet.version}</caption>
            <thead>
              <tr className="border-b-2 border-foreground/60">
                <th scope="col" className="py-2 pr-4">Created</th>
                <th scope="col" className="py-2 pr-4">Works until</th>
                <th scope="col" className="py-2 pr-4">Opens</th>
                <th scope="col" className="py-2 pr-4">Status</th>
                <th scope="col" className="py-2">
                  <span className="sr-only">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {packet.shareLinks.map((link) => (
                <tr key={link.id} className="border-b border-border align-top">
                  <th scope="row" className="py-3 pr-4 font-normal">
                    {at(link.createdAt)} by {link.createdBy}
                  </th>
                  <td className="py-3 pr-4">
                    End of {formatCalendarDate(link.expiresOn)} ({shareLinkExpiryLabel(link.expiry).toLowerCase()})
                  </td>
                  <td className="py-3 pr-4">{link.opens}</td>
                  <td className="py-3 pr-4">
                    {link.status === "open"
                      ? "Working"
                      : link.status === "expired"
                        ? "Expired"
                        : `Turned off ${at(link.turnedOff!.at)} by ${link.turnedOff!.by}`}
                  </td>
                  <td className="py-3">
                    {link.status === "open" && <TurnOffShareLinkForm associationId={associationId} shareLinkId={link.id} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {canShare && (
        <CreateShareLinkForm associationId={associationId} boardPacketVersionId={packet.id} version={packet.version} />
      )}
    </section>
  );
}

/** Short names for the checklist's lines, as their headings. */
const DUTY_NAMES = {
  board_posting: "Post or mail the notice",
  hyperlinked_email: "E-mail the hyperlinked notice",
  fourteen_day: "Mail and post the notice 14 days ahead",
  bylaws_rule: "Follow your bylaws' notice rule",
  actual_notice: "Give actual notice to owners",
  budget_notice: "Deliver the notice and proposed budget",
  affidavit: "Upload the notice affidavit",
} as const satisfies Record<NoticeDuty, string>;

/** A condominium's own names where its lines differ (D-264). */
const CONDOMINIUM_DUTY_NAMES: Partial<Record<NoticeDuty, string>> = {
  board_posting: "Post the notice on the condominium property",
  actual_notice: "Mail and post the notice",
};

function dutyName(duty: NoticeDuty, words: Words): string {
  return (words.chapter === "718" ? CONDOMINIUM_DUTY_NAMES[duty] : undefined) ?? DUTY_NAMES[duty];
}

/**
 * The notice duties outside the app (D-079, D-135): one line each, set by the
 * notice settings, ticked "done on <date>" or, once overdue, closed as Not done
 * with a reason. Then the printable Notice and the mailing list to do them with.
 */
function NoticeDuties({
  associationId,
  noticeId,
  checklist,
  noticeKind,
  words,
  today,
  at,
}: {
  associationId: string;
  noticeId: string;
  checklist: DutyChecklist;
  noticeKind: string;
  words: Words;
  today: string;
  at: (instant: Date) => string;
}) {
  const { lines, withdrawn, latest } = checklist;
  return (
    <Section id="duties" title="Notice duties outside the app">
      <p className="max-w-prose">
        Publishing puts the Notice on the Notices Page. These are the notice duties still done outside the app, set by
        {words.chapter === "718" ? " Chapter 718 and the agenda's flags." : " the notice settings on the Association record."} Tick each one when it is done: a tick is a record, not evidence,
        and never blocks anything. Once a line&apos;s due time has passed, you can close it as Not done with the reason.
        Due times are the same working reading as the deadline above.
      </p>
      {withdrawn && (
        <p className="mt-4 max-w-prose font-semibold">This Notice was withdrawn, so its notice duties no longer apply.</p>
      )}
      {lines.length === 0 ? (
        <p className="mt-4 max-w-prose font-semibold">
          {noticeKind === "emergency"
            ? `No notice duties: the notice periods apply “except in an emergency” (${words.chapter === "718" ? "§ 718.112(2)(c)1." : "§ 720.303(2)(c)1"}).`
            : `No notice duties: the new date, time and place were announced before adjournment (${words.chapter === "718" ? "L-46" : "§ 720.306(7)"}).`}
        </p>
      ) : (
        <ul aria-label="Notice duties" className="mt-6 space-y-6">
          {lines.map((line) => {
            const { status } = line;
            const name = dutyName(line.duty, words);
            return (
              <li key={line.duty} className="rounded-md border-2 border-border p-4">
                <h3 className="text-xl font-semibold">{name}</h3>
                <p className="mt-1 max-w-prose">{line.text}</p>
                <p className="mt-1">
                  Due by {at(line.dueAt)} <span className="text-muted-foreground">({line.citation})</span>
                </p>
                {status.outcome === "done" && (
                  <p className="mt-2 font-semibold">
                    Done on {formatCalendarDate(status.doneOn)}, ticked by {status.recordedBy} {at(status.recordedAt)}
                  </p>
                )}
                {status.outcome === "not_done" && (
                  <p className="mt-2">
                    <strong>Not done</strong>, recorded by {status.recordedBy} {at(status.recordedAt)}:{" "}
                    <span className="whitespace-pre-line">{status.reason}</span>
                  </p>
                )}
                {(status.outcome === "done" || status.outcome === "not_done") && status.noticeVersion < latest.version && (
                  <p className="mt-1 text-muted-foreground">
                    Recorded against version {status.noticeVersion}; the Notice has been corrected since.
                  </p>
                )}
                {status.outcome === "uploaded" && (
                  <p className="mt-2 font-semibold">
                    Uploaded {at(status.uploadedAt)}: see <a href="#affidavit-heading">Notice affidavit</a>.
                  </p>
                )}
                {status.outcome === "open" && (
                  <>
                    <p className="mt-2 font-semibold">{status.overdue ? "Overdue" : "Not ticked yet"}</p>
                    {!withdrawn && (
                      <div className="mt-3">
                        {line.duty === "affidavit" ? (
                          <p className="max-w-prose">
                            Upload it under <a href="#affidavit-heading">Notice affidavit</a> once it is signed.
                          </p>
                        ) : (
                          <TickNoticeDutyForm
                            associationId={associationId}
                            noticeId={noticeId}
                            duty={line.duty}
                            label={name}
                            today={today}
                          />
                        )}
                        {status.overdue && (
                          <NoticeDutyNotDoneForm associationId={associationId} noticeId={noticeId} duty={line.duty} label={name} />
                        )}
                      </div>
                    )}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {!withdrawn && (
        <>
          <h3 className="mt-8 text-xl font-semibold">Print and mail</h3>
          <p className="mt-2 max-w-prose">
            Both are made from version {latest.version} as published, and every download is logged.
          </p>
          <form method="post" action={`/associations/${associationId}/notices/${noticeId}/print`} className="mt-4">
            <SubmitButton>Download the printable Notice</SubmitButton>
          </form>
          <form
            method="post"
            action={`/associations/${associationId}/notices/${noticeId}/mailing-list`}
            aria-label="Download the mailing list"
            className="mt-6"
          >
            <CheckboxField
              name="includeEmails"
              label="Include consented notice e-mails"
              hint={`Only owners who consented in writing to notice by e-mail have one. Keep the list private: it is Roster data, never posted (${ownerContactsLaw(words.chapter)}).`}
            />
            <SubmitButton>Download the mailing list</SubmitButton>
          </form>
        </>
      )}
    </Section>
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
