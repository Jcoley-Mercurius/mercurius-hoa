import type { Words } from "@/lib/words";
import type { GoverningChapter } from "@/server/associations/governing-chapter";
import type { NoticeDuty } from "@/server/db/schema.generated";
import {
  BOARD_MEETING_NOTICE_HOURS,
  deadlineOf,
  type AgendaFlags,
  type NoticeDeadline,
  type NoticeMeetingType,
} from "./deadline";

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
 * A condominium's lines follow Chapter 718 instead (D-264), whatever the bylaws
 * settings say; only the website-notice answer carries over (D-287):
 *
 * - A regular Board Meeting: post it conspicuously at the place on the
 *   condominium property the Board's rule designates, 48 continuous hours
 *   before; or, for a special assessment or unit-use rule change, mail, deliver
 *   or e-mail it and post it 14 days before, with an affidavit
 *   (§ 718.112(2)(c)1.–2.).
 * - Any Board Meeting, once the Board has adopted the § 718.112(2)(c)2. website
 *   rule: the hyperlinked e-mail to unit owners whose e-mail addresses are in
 *   the official records, beside the posting line, never in place of it (D-287).
 * - A Unit Owners' Meeting: mail, deliver or e-mail it, with its agenda, and post
 *   it, by its delivery deadline, with an affidavit or certificate of mailing
 *   (§ 718.112(2)(d)4.).
 * - Either, with a proposed annual budget: deliver the notice and the proposed
 *   budget 14 days before, with an affidavit (§ 718.112(2)(e)1.).
 * - One affidavit line covers every affidavit the meeting needs, due by the
 *   meeting's start, like L-15. Uploading it Publishes it under Affidavits
 *   (§ 718.111(12)(g)2.r, D-275).
 *
 * Website posting never does any of these (D-264), and a Unit Owners' Meeting
 * gets no hyperlinked e-mail line (L-52).
 *
 * Every due time is the same working reading as the Notice's deadline: counted
 * back from the meeting's start by clock time in the Association's time zone
 * (L-19, L-23).
 */

export interface DutySettings {
  /** Chapter 720 or 718: which rules set the lines (D-264). */
  governingChapter: GoverningChapter;
  /** The bylaws' Members' Meeting notice period, in days (L-12). */
  membersMeetingNoticeDays: number;
  /** Whether the bylaws set their own Members' Meeting notice rule; when they don't, the affidavit applies (L-15). */
  membersMeetingBylawsOwnRule: boolean;
  /** The bylaws' own Board Meeting notice rule, summarised; null when they set none (D-079). */
  boardMeetingBylawsRule: string | null;
  /** Whether the Association has adopted the website-posting rule: § 720.303(2)(c)1 (L-5) or § 718.112(2)(c)2. (D-287). */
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
export function noticeDuties(meeting: DutyMeeting, settings: DutySettings, timeZone: string, words: Words): DutyLine[] {
  const deadline = deadlineOf(meeting, {
    startsAt: meeting.startsAt,
    timeZone,
    settings: {
      governingChapter: settings.governingChapter,
      membersMeetingNoticeDays: settings.membersMeetingNoticeDays,
      boardMeetingBylawsOwnRule: settings.boardMeetingBylawsRule !== null,
    },
    // The checklist doesn't care whether publishing was late.
    publishAt: meeting.startsAt,
  });
  if (deadline.period === null) return [];
  if (settings.governingChapter === "718") return condominiumDuties(meeting, deadline, settings, words);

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

/** "At least 14 days before such a meeting" (§ 718.112(2)(e)1.). */
const BUDGET_NOTICE_DAYS = 14;

/** A condominium's lines (D-264): the meeting has a deadline, so it isn't an emergency or announced. */
function condominiumDuties(
  meeting: DutyMeeting,
  deadline: Extract<NoticeDeadline, { period: string }>,
  settings: DutySettings,
  words: Words,
): DutyLine[] {
  const owners = words.parcelOwner.toLowerCase();
  const lines: DutyLine[] = [];
  const citations: string[] = [];
  if (meeting.meetingType === "members_meeting") {
    lines.push({
      duty: "actual_notice",
      text:
        `Mail, hand deliver or e-mail (to the address each ${owners} gave for it) the notice, with its agenda, to every ` +
        `${owners}, and post it in a conspicuous place on the condominium property` +
        `${meeting.meetingKind === "annual" ? " for at least 14 continuous days" : ""}. Publishing on the website doesn't do this.`,
      citation: "§ 718.112(2)(d)4.",
      dueAt: deadline.deliveryDeadline!,
    });
    citations.push("§ 718.112(2)(d)4.");
  } else if (deadline.setBy.includes("special_assessment") || deadline.setBy.includes("parcel_use_rule_change")) {
    lines.push({
      duty: "fourteen_day",
      text: `Mail, deliver or e-mail the notice to every ${owners}, and post it conspicuously on the condominium property, at least 14 days before. Posting on the website doesn't do this.`,
      citation: "§ 718.112(2)(c)1.",
      dueAt: deadline.websiteDeadline,
    });
    citations.push("§ 718.112(2)(c)1.");
  } else {
    lines.push({
      duty: "board_posting",
      text: `Post the notice, with every agenda item, conspicuously at the place on the condominium property your Board's rule designates, at least ${BOARD_MEETING_NOTICE_HOURS} continuous hours before. Posting on the website doesn't do this.`,
      citation: "§ 718.112(2)(c)1.–2.",
      dueAt: deadline.websiteDeadline,
    });
  }
  if (meeting.meetingType === "board_meeting" && settings.websiteNoticeRuleAdopted) {
    lines.push({
      duty: "hyperlinked_email",
      text: `E-mail the notice, with a hyperlink to it on the website, to each ${owners} whose e-mail address is in the official records.`,
      citation: "§ 718.112(2)(c)2.",
      dueAt: deadline.websiteDeadline,
    });
  }
  if (meeting.agenda.some((item) => item.proposedBudget)) {
    lines.push({
      duty: "budget_notice",
      text: `Hand deliver, mail or e-mail to every ${owners} the notice and a copy of the proposed annual budget, at least ${BUDGET_NOTICE_DAYS} days before.`,
      citation: "§ 718.112(2)(e)1.",
      // A budget item makes a Board Meeting's website deadline 14 days; a Unit Owners' Meeting's always is ((g)2.m).
      dueAt: deadline.websiteDeadline,
    });
    citations.push("§ 718.112(2)(e)1.");
  }
  if (citations.length > 0) {
    lines.push({
      duty: "affidavit",
      text:
        meeting.meetingType === "members_meeting"
          ? "Upload the affidavit of notice, or the United States Postal Service certificate of mailing, signed by the person who gave notice. It is Published to the Owner Area under Affidavits."
          : "Upload the affidavit of notice, signed by the person who gave it. It is Published to the Owner Area under Affidavits.",
      citation: [...citations, "§ 718.111(12)(g)2.r"].join("; "),
      dueAt: meeting.startsAt,
    });
  }
  return lines;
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
