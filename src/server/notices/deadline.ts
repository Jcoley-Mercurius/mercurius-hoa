import type { GoverningChapter } from "@/server/associations/governing-chapter";
import { addDays } from "@/server/clock/calendar";

/**
 * The notice-deadline rule module (pure, no I/O). It works out when a Notice is
 * due on the website and whether a publish time is late (D-025, D-077).
 *
 * Every deadline is a working reading that the Manager confirms against their
 * bylaws (L-19). Periods are counted back from the meeting's start time, by clock
 * time, in the Association's time zone, never as whole days (L-23, an
 * interpretation awaiting counsel).
 *
 * A Board Meeting's period is 48 hours, or 14 days when any Agenda Item carries a
 * flag that needs it: the strictest flag wins, so the Manager never picks a
 * "14-day meeting" (D-076). An emergency has no deadline (D-078).
 *
 * An annual or special Members' Meeting goes on the website 14 days ahead
 * ((4)(b)1.l), and its actual notice is delivered by the bylaws' period, or 14
 * days if they are silent: two deadlines (L-12). An adjourned one follows
 * § 720.306(7)'s pointer to the Board Meeting rules: late under 48 hours, with a
 * note under 14 days that (4)(b)1.l may also apply (L-13). Announced before
 * adjournment, it needs no Notice, so it has no deadline (D-077).
 *
 * An upcoming meeting already noticed on the previous website may carry the time
 * it was first posted there (D-144). The late check still runs on the Mercurius
 * HOA publish time. When that earlier posting was itself on time, at or before
 * the calculated website deadline, the Workspace shows "Noticed earlier on the
 * previous website" in place of the late warning, so a late Publish needs no
 * acknowledgement. A posting there after the deadline doesn't stand in for the
 * warning: it stays, and needs acknowledging (D-236).
 *
 * A condominium's deadlines follow Chapter 718 (D-264). A Board Meeting is 48
 * hours, or 14 days for a nonemergency special assessment, a unit-use rule
 * change or a proposed annual budget (§ 718.112(2)(c)1., (2)(e)1.); a petitioned
 * item sets no period of its own there. A Unit Owners' Meeting goes on the
 * website 14 days ahead ((g)2.m). Its notice is delivered and posted 14 days
 * ahead for an annual meeting, and within the bylaws' timeframe for any other,
 * 14 days if they are silent (§ 718.112(2)(d)4.). An adjourned one not announced
 * before adjournment is a meeting "other than an annual meeting" (L-46).
 */

export type NoticeMeetingType = "board_meeting" | "members_meeting";

/** Only a Board Meeting can be an emergency (D-078). */
export type BoardMeetingKind = "regular" | "emergency";

export type MembersMeetingKind = "annual" | "special" | "adjourned";

/**
 * The flags on one Agenda Item that bear on the deadline (D-076). An owner
 * petition is flagged by the date it was received.
 */
export interface AgendaFlags {
  /** Assessments to be considered (§ 720.303(2)(c)2): regular or special. */
  assessment: "regular" | "special" | null;
  /** An amendment to rules regarding parcel use (§ 720.303(2)(c)2). */
  parcelUseRuleChange: boolean;
  /** When the owners' petition was received (§ 720.303(2)(d), § 718.112(2)(c)1.), YYYY-MM-DD, or null. */
  petitionReceivedOn: string | null;
  /** A condominium's proposed annual budget to be considered (§ 718.112(2)(e)1., D-273). */
  proposedBudget: boolean;
}

/** Why a Notice needs 14 days, in the order the Workspace names them. */
export type FourteenDayRule = "special_assessment" | "parcel_use_rule_change" | "owner_petition" | "proposed_budget";

/** The Association's notice settings (D-069, D-079). */
export interface NoticeSettings {
  /** Chapter 720 or 718: which rules set the deadlines (D-264). */
  governingChapter: GoverningChapter;
  /** The bylaws' Members' Meeting notice period, in days: the delivery deadline (L-12). */
  membersMeetingNoticeDays: number;
  /**
   * Whether the bylaws set their own Board Meeting notice rule. It changes the
   * notice checklist (D-079), not the website deadline, which stays a working
   * reading for the Manager to confirm.
   */
  boardMeetingBylawsOwnRule: boolean;
}

export interface MeetingTiming {
  /** The instant the meeting starts. */
  startsAt: Date;
  /** The Association's time zone (D-069). */
  timeZone: string;
  settings: NoticeSettings;
  /** When the Notice is, or would be, published. */
  publishAt: Date;
  /** When the meeting was first posted on the previous website, if the Manager recorded it (D-144). */
  firstPostedOnPreviousWebsite?: Date | null;
}

export type NoticeDeadlineInput =
  | (MeetingTiming & {
      meetingType: "board_meeting";
      meetingKind: BoardMeetingKind;
      /** The flags of every Agenda Item on the Notice. */
      agenda: readonly AgendaFlags[];
    })
  | (MeetingTiming & {
      meetingType: "members_meeting";
      meetingKind: MembersMeetingKind;
      /** An adjourned meeting whose new date, time and place were announced before adjournment (§ 720.306(7)). */
      announcedBeforeAdjournment: boolean;
    });

export type NoticeDeadline =
  | {
      period: "48 hours" | "14 days";
      /** The last moment the Notice can go on the website on time. */
      websiteDeadline: Date;
      /** Whether publishing at `publishAt` misses it. Late is a warning, never a refusal (D-025). */
      late: boolean;
      /**
       * Whether the Workspace warns that it is late: late, and not noticed earlier
       * on the previous website by the deadline (D-144, D-236). It still warns when
       * the earlier posting there was late too. Only a warning needs acknowledging.
       */
      lateWarning: boolean;
      /**
       * Late, but first posted on the previous website at or before the deadline:
       * the note shown in place of the warning (D-144, D-236).
       */
      noticedEarlier: boolean;
      /** The Board Meeting rules that make it 14 days, each once; empty otherwise. */
      setBy: FourteenDayRule[];
      /**
       * An annual or special Members' Meeting's delivery deadline: the bylaws'
       * period before the meeting, for the actual notice given outside the app
       * (L-12, L-14). Null for every other meeting.
       */
      deliveryDeadline: Date | null;
      /**
       * An adjourned Members' Meeting published under 14 days ahead: a note, not
       * a warning, that (4)(b)1.l's 14 days may also apply (L-13, unresolved).
       */
      mayNeedFourteenDays: boolean;
    }
  | {
      period: null;
      websiteDeadline: null;
      late: false;
      lateWarning: false;
      noticedEarlier: false;
      setBy: [];
      deliveryDeadline: null;
      mayNeedFourteenDays: false;
      /** Why there is none: an emergency (D-078), or an adjourned meeting announced before adjournment (D-077). */
      none: "emergency" | "announced_before_adjournment";
    };

/** "Posted … at least 48 hours in advance of a meeting, except in an emergency" (§ 720.303(2)(c)1). */
export const BOARD_MEETING_NOTICE_HOURS = 48;

/** "Not less than 14 days before the meeting" (§ 720.303(2)(c)2), also for a petition item ((2)(d)). */
export const FLAGGED_NOTICE_DAYS = 14;

/** A Members' Meeting's notice goes on the website "at least 14 days before the meeting" ((4)(b)1.l). */
export const MEMBERS_MEETING_NOTICE_DAYS = 14;

/** An annual Unit Owners' Meeting's notice is delivered and posted "at least 14 days before" (§ 718.112(2)(d)4.). */
export const ANNUAL_UNIT_OWNERS_MEETING_DAYS = 14;

/**
 * A petitioned item goes on an agenda "within 60 days of receipt" (§ 720.303(2)(d)),
 * or "within 60 days after receipt of the petition" (§ 718.112(2)(c)1.).
 */
export const PETITION_PLACE_BY_DAYS = 60;

export function noticeDeadline(input: NoticeDeadlineInput): NoticeDeadline {
  if (input.meetingType === "members_meeting") return membersMeetingDeadline(input);
  if (input.meetingKind === "emergency") return noDeadline("emergency");

  const setBy = fourteenDayRules(input.agenda, input.settings.governingChapter);
  const hours = setBy.length > 0 ? FLAGGED_NOTICE_DAYS * 24 : BOARD_MEETING_NOTICE_HOURS;
  const websiteDeadline = hoursBefore(input.startsAt, hours, input.timeZone);
  return {
    period: setBy.length > 0 ? "14 days" : "48 hours",
    websiteDeadline,
    ...lateCheck(input, websiteDeadline),
    setBy,
    deliveryDeadline: null,
    mayNeedFourteenDays: false,
  };
}

/**
 * The deadline for a Notice as it reads, its working copy or a published
 * version, when published at the given moment.
 */
export function deadlineOf(
  notice: {
    meetingType: NoticeMeetingType;
    meetingKind: string;
    agenda: readonly AgendaFlags[];
    announcedBeforeAdjournment: boolean;
  },
  timing: MeetingTiming,
): NoticeDeadline {
  if (notice.meetingType === "members_meeting") {
    return noticeDeadline({
      ...timing,
      meetingType: "members_meeting",
      meetingKind: notice.meetingKind as MembersMeetingKind,
      announcedBeforeAdjournment: notice.announcedBeforeAdjournment,
    });
  }
  return noticeDeadline({
    ...timing,
    meetingType: "board_meeting",
    meetingKind: notice.meetingKind === "emergency" ? "emergency" : "regular",
    agenda: notice.agenda,
  });
}

function membersMeetingDeadline(input: Extract<NoticeDeadlineInput, { meetingType: "members_meeting" }>): NoticeDeadline {
  const { startsAt, timeZone, publishAt } = input;
  if (input.settings.governingChapter === "718") return unitOwnersMeetingDeadline(input);
  if (input.meetingKind === "adjourned") {
    if (input.announcedBeforeAdjournment) return noDeadline("announced_before_adjournment");
    const websiteDeadline = hoursBefore(startsAt, BOARD_MEETING_NOTICE_HOURS, timeZone);
    const fourteenDays = hoursBefore(startsAt, MEMBERS_MEETING_NOTICE_DAYS * 24, timeZone);
    return {
      period: "48 hours",
      websiteDeadline,
      ...lateCheck(input, websiteDeadline),
      setBy: [],
      deliveryDeadline: null,
      mayNeedFourteenDays: isLate(publishAt, fourteenDays),
    };
  }
  const websiteDeadline = hoursBefore(startsAt, MEMBERS_MEETING_NOTICE_DAYS * 24, timeZone);
  return {
    period: "14 days",
    websiteDeadline,
    ...lateCheck(input, websiteDeadline),
    setBy: [],
    deliveryDeadline: hoursBefore(startsAt, input.settings.membersMeetingNoticeDays * 24, timeZone),
    mayNeedFourteenDays: false,
  };
}

/**
 * A condominium's Unit Owners' Meeting: on the website 14 days ahead ((g)2.m),
 * and delivered and posted 14 days ahead for an annual meeting or by the bylaws'
 * timeframe for any other (§ 718.112(2)(d)4.). The Association record's notice
 * period is the bylaws' timeframe, 14 days unless the Manager says otherwise.
 * An adjourned meeting announced before adjournment needs no Notice (L-46).
 */
function unitOwnersMeetingDeadline(input: Extract<NoticeDeadlineInput, { meetingType: "members_meeting" }>): NoticeDeadline {
  const { startsAt, timeZone } = input;
  if (input.meetingKind === "adjourned" && input.announcedBeforeAdjournment) {
    return noDeadline("announced_before_adjournment");
  }
  const websiteDeadline = hoursBefore(startsAt, MEMBERS_MEETING_NOTICE_DAYS * 24, timeZone);
  const deliveryDays = input.meetingKind === "annual" ? ANNUAL_UNIT_OWNERS_MEETING_DAYS : input.settings.membersMeetingNoticeDays;
  return {
    period: "14 days",
    websiteDeadline,
    ...lateCheck(input, websiteDeadline),
    setBy: [],
    deliveryDeadline: hoursBefore(startsAt, deliveryDays * 24, timeZone),
    mayNeedFourteenDays: false,
  };
}

function noDeadline(none: "emergency" | "announced_before_adjournment"): NoticeDeadline {
  return {
    period: null,
    websiteDeadline: null,
    late: false,
    lateWarning: false,
    noticedEarlier: false,
    setBy: [],
    deliveryDeadline: null,
    mayNeedFourteenDays: false,
    none,
  };
}

/**
 * The late check, made on the Mercurius HOA publish time whatever the previous
 * website shows, and whether it is a warning or, with an earlier posting there by
 * the deadline, the note in its place (D-077, D-144, D-236).
 */
function lateCheck(timing: MeetingTiming, websiteDeadline: Date) {
  const late = isLate(timing.publishAt, websiteDeadline);
  const noticedEarlier = late && postedOnPreviousWebsiteInTime(timing.firstPostedOnPreviousWebsite, websiteDeadline);
  return { late, lateWarning: late && !noticedEarlier, noticedEarlier };
}

/**
 * Whether the meeting was first posted on the previous website at or before the
 * website deadline, by the same comparison as the late check (D-236). False
 * when nothing is recorded, or when there is no deadline.
 */
export function postedOnPreviousWebsiteInTime(
  firstPosted: Date | null | undefined,
  websiteDeadline: Date | null,
): boolean {
  return firstPosted != null && websiteDeadline !== null && !isLate(firstPosted, websiteDeadline);
}

/** Exactly at the deadline is exactly the full period ahead, which is on time. */
function isLate(publishAt: Date, deadline: Date): boolean {
  return publishAt.getTime() > deadline.getTime();
}

/**
 * A nonemergency special assessment, a parcel-use rule change or a petitioned
 * item needs 14 days. A regular assessment needs only its statement on the
 * Notice (§ 720.303(2)(c)2).
 *
 * In a condominium, a special assessment, a unit-use rule change or a proposed
 * annual budget needs 14 days (§ 718.112(2)(c)1., (2)(e)1.). A petitioned item
 * goes on the agenda within 60 days but its meeting keeps the 48 hours
 * (§ 718.112(2)(c)1.).
 */
function fourteenDayRules(agenda: readonly AgendaFlags[], chapter: GoverningChapter): FourteenDayRule[] {
  const rules: FourteenDayRule[] = [];
  if (agenda.some((item) => item.assessment === "special")) rules.push("special_assessment");
  if (agenda.some((item) => item.parcelUseRuleChange)) rules.push("parcel_use_rule_change");
  if (chapter === "720" && agenda.some((item) => item.petitionReceivedOn !== null)) rules.push("owner_petition");
  if (chapter === "718" && agenda.some((item) => item.proposedBudget)) rules.push("proposed_budget");
  return rules;
}

/**
 * "Documents to be considered and voted on … or listed on the agenda" are posted
 * "at least 7 days before" a Members' Meeting ((4)(b)1.l), and a Unit Owners'
 * Meeting (§ 718.111(12)(g)2.m).
 */
export const MEMBERS_MEETING_DOCUMENT_DAYS = 7;

/**
 * What a posted meeting document's deadline is worked out from (D-080): a Board
 * Meeting's Notice, or a Members' Meeting's start.
 */
export type DocumentDeadlineInput =
  | Extract<NoticeDeadlineInput, { meetingType: "board_meeting" }>
  | { meetingType: "members_meeting"; startsAt: Date; timeZone: string; publishAt: Date };

export type DocumentDeadline = { websiteDeadline: Date; late: boolean } | { websiteDeadline: null; late: false };

/**
 * A posted meeting document's own deadline and late check (D-080). On a Board
 * Meeting it carries the Notice's deadline ((4)(b)1.m), so an emergency has none.
 * On a Members' Meeting it is 7 days before the meeting starts ((4)(b)1.l), by
 * the same clock-time reading as every other period (L-23).
 */
export function documentDeadline(input: DocumentDeadlineInput): DocumentDeadline {
  if (input.meetingType === "board_meeting") {
    const { websiteDeadline, late } = noticeDeadline(input);
    return websiteDeadline ? { websiteDeadline, late } : { websiteDeadline: null, late: false };
  }
  const websiteDeadline = hoursBefore(input.startsAt, MEMBERS_MEETING_DOCUMENT_DAYS * 24, input.timeZone);
  return { websiteDeadline, late: isLate(input.publishAt, websiteDeadline) };
}

/** What a meeting's posted documents are checked against: the Notice as published. */
export interface PublishedMeeting {
  meetingType: "board_meeting" | "members_meeting";
  meetingKind: string;
  /** The instant the meeting starts. */
  startsAt: Date;
  agenda: readonly AgendaFlags[];
}

/** A posted document's deadline for a meeting as its Notice was published (D-080). */
export function meetingDocumentDeadline(
  meeting: PublishedMeeting,
  association: { timeZone: string; settings: NoticeSettings },
  publishAt: Date,
): DocumentDeadline {
  const { startsAt, agenda } = meeting;
  const { timeZone, settings } = association;
  if (meeting.meetingType === "members_meeting") {
    return documentDeadline({ meetingType: "members_meeting", startsAt, timeZone, publishAt });
  }
  const meetingKind: BoardMeetingKind = meeting.meetingKind === "emergency" ? "emergency" : "regular";
  return documentDeadline({ meetingType: "board_meeting", meetingKind, agenda, startsAt, timeZone, settings, publishAt });
}

/**
 * The last date a petitioned item can be placed on an agenda: 60 days after the
 * petition was received, counted as calendar dates.
 */
export function petitionPlaceBy(receivedOn: string): string {
  const date = new Date(`${receivedOn}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + PETITION_PLACE_BY_DAYS);
  return date.toISOString().slice(0, 10);
}

/**
 * A whole number of hours before an instant, by clock time. Across a
 * daylight-saving change "48 hours before 6:30 pm" could mean 48 elapsed hours
 * or 6:30 pm two days earlier, an hour apart. L-23's reading is conservative, so
 * the earlier of the two is the deadline: a late warning is never missed, and at
 * worst one comes an hour early.
 */
function hoursBefore(instant: Date, hours: number, timeZone: string): Date {
  const elapsed = instant.getTime() - hours * 60 * 60 * 1000;
  if (hours % 24 !== 0) return new Date(elapsed);
  const sameClockTime = addDays(instant, -hours / 24, timeZone).getTime();
  return new Date(Math.min(elapsed, sameClockTime));
}
