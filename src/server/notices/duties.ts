import type { NoticeDuty } from "@/server/db/schema.generated";
import { BOARD_MEETING_NOTICE_HOURS, deadlineOf, type AgendaFlags, type NoticeMeetingType } from "./deadline";

export type { NoticeDuty } from "@/server/db/schema.generated";

/**
 * The notice duty checklist (D-079, D-139 N3–N4), pure. After Publish, a Notice
 * lists the notice duties its Association still does outside the app, set by
 * the notice settings. Each line is ticked "done on <date>" as a record, never
 * evidence, and never blocks anything; once its due time has passed, an
 * unticked line can be closed as Not done with a reason (D-135).
 *
 * - A regular Board Meeting:
 *   - bylaws with their own Board Meeting notice rule: "Follow your bylaws'
 *     notice rule", which replaces the statutory lines (D-079);
 *   - an agenda that needs 14 days: mail, deliver or e-mail (with consent) and
 *     post in the community 14 days before (§ 720.303(2)(c)2, (2)(d));
 *   - the (2)(c)1 rule adopted: the hyperlinked e-mail to owners with a
 *     consented notice e-mail (§ 720.303(2)(c)1, L-5);
 *   - otherwise: post in the community 48 hours before, or mail or deliver 7
 *     days before (§ 720.303(2)(c)1, L-5). Posting on the website doesn't meet it.
 * - An emergency Board Meeting has none: the notice periods apply "except in an
 *   emergency" (§ 720.303(2)(c)1, D-078).
 * - An annual or special Members' Meeting: actual notice by mail, delivery or
 *   consented e-mail by the bylaws' delivery deadline (§ 720.306(5), L-12, L-14),
 *   and, when the bylaws have no notice rule of their own, the signed affidavit,
 *   by the meeting's start (L-15). The affidavit is met by uploading it.
 * - An adjourned Members' Meeting follows § 720.306(7)'s pointer to the Board
 *   Meeting rules, as its deadline does: the posting or hyperlinked-email line,
 *   48 hours before (L-13, an interpretation). Announced before adjournment, it
 *   needs no notice, so it has none (D-077).
 *
 * Every due time is the same working reading as the Notice's deadline: counted
 * back from the meeting's start by clock time in the Association's time zone
 * (L-19, L-23).
 */

export interface DutySettings {
  /** The bylaws' Members' Meeting notice period, in days (L-12). */
  membersMeetingNoticeDays: number;
  /** Whether the bylaws set their own Members' Meeting notice rule; when they don't, the affidavit applies (L-15). */
  membersMeetingBylawsOwnRule: boolean;
  /** The bylaws' own Board Meeting notice rule, summarised; null when they set none (D-079). */
  boardMeetingBylawsRule: string | null;
  /** Whether the Association has adopted the § 720.303(2)(c)1 website-posting rule (L-5). */
  websiteNoticeRuleAdopted: boolean;
}

export interface DutyMeeting {
  meetingType: NoticeMeetingType;
  meetingKind: string;
  agenda: readonly AgendaFlags[];
  announcedBeforeAdjournment: boolean;
  /** The instant the meeting starts. */
  startsAt: Date;
}

export interface DutyLine {
  duty: NoticeDuty;
  /** What to do, as the checklist says it. */
  text: string;
  citation: string;
  /** The last moment it is on time; after it, an open line is overdue. */
  dueAt: Date;
}

/** "Mail or deliver at least 7 days before" (§ 720.303(2)(c)1). */
const MAILED_BOARD_NOTICE_DAYS = 7;

/** The checklist lines for a Notice as published, in the order the Workspace lists them. */
export function noticeDuties(meeting: DutyMeeting, settings: DutySettings, timeZone: string): DutyLine[] {
  const deadline = deadlineOf(meeting, {
    startsAt: meeting.startsAt,
    timeZone,
    settings: {
      membersMeetingNoticeDays: settings.membersMeetingNoticeDays,
      boardMeetingBylawsOwnRule: settings.boardMeetingBylawsRule !== null,
    },
    // The checklist doesn't care whether publishing was late.
    publishAt: meeting.startsAt,
  });
  if (deadline.period === null) return [];

  if (meeting.meetingType === "members_meeting" && deadline.deliveryDeadline) {
    const lines: DutyLine[] = [
      {
        duty: "actual_notice",
        text: "Give actual notice to every owner by mail, delivery, or e-mail to owners who consented in writing. Publishing on the website doesn't do this.",
        citation: "§ 720.306(5); L-12, L-14",
        dueAt: deadline.deliveryDeadline,
      },
    ];
    if (!settings.membersMeetingBylawsOwnRule) {
      lines.push({
        duty: "affidavit",
        text: "Upload the affidavit of notice, signed by the person who gave it, to keep among the official records.",
        citation: "§ 720.306(5); L-15",
        dueAt: meeting.startsAt,
      });
    }
    return lines;
  }

  const { websiteDeadline } = deadline;
  if (meeting.meetingType === "board_meeting" && settings.boardMeetingBylawsRule !== null) {
    return [
      {
        duty: "bylaws_rule",
        text: `Follow your bylaws' notice rule: ${settings.boardMeetingBylawsRule}`,
        citation: "§ 720.303(2)(c)",
        dueAt: websiteDeadline,
      },
    ];
  }
  if (deadline.setBy.length > 0) {
    return [
      {
        duty: "fourteen_day",
        text: "Mail, deliver, or e-mail (to owners who consented in writing) the notice, and post it in a conspicuous place in the community.",
        citation: "§ 720.303(2)(c)2",
        dueAt: websiteDeadline,
      },
    ];
  }
  if (settings.websiteNoticeRuleAdopted) {
    return [
      {
        duty: "hyperlinked_email",
        text: "E-mail the notice, with a hyperlink to it on the website, to owners with a consented notice e-mail.",
        citation: "§ 720.303(2)(c)1; L-5",
        dueAt: websiteDeadline,
      },
    ];
  }
  return [
    {
      duty: "board_posting",
      text: `Post the notice in a conspicuous place in the community at least ${BOARD_MEETING_NOTICE_HOURS} hours before, or mail or deliver it to owners at least ${MAILED_BOARD_NOTICE_DAYS} days before. Posting on the website doesn't do this.`,
      citation: "§ 720.303(2)(c)1; L-5",
      dueAt: websiteDeadline,
    },
  ];
}

/** What has been recorded against a line. */
export type DutyRecord =
  | { outcome: "done"; doneOn: string; recordedAt: Date; recordedBy: string; noticeVersion: number }
  | { outcome: "not_done"; reason: string; recordedAt: Date; recordedBy: string; noticeVersion: number };

/** Where a line stands. */
export type DutyStatus =
  | DutyRecord
  /** The affidavit line, met by an upload. */
  | { outcome: "uploaded"; uploadedAt: Date }
  | { outcome: "open"; overdue: boolean };

export function dutyStatus(
  line: DutyLine,
  record: DutyRecord | undefined,
  { now, affidavitUploadedAt }: { now: Date; affidavitUploadedAt: Date | null },
): DutyStatus {
  if (line.duty === "affidavit" && affidavitUploadedAt) return { outcome: "uploaded", uploadedAt: affidavitUploadedAt };
  if (record) return record;
  return { outcome: "open", overdue: now.getTime() > line.dueAt.getTime() };
}
