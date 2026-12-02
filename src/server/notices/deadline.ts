import { addDays } from "@/server/clock/calendar";

/**
 * The notice-deadline rule module (pure, no I/O). It works out when a Notice is
 * due on the website and whether a publish time is late (D-025, D-077).
 *
 * Every deadline is a working reading that the Manager confirms against their
 * bylaws (L-19). Periods are counted back from the meeting's start time, by clock
 * time, in the Association's time zone, never as whole days (L-23, an
 * interpretation awaiting counsel). Later tickets add agenda flags, Members'
 * Meetings, adjourned and emergency meetings.
 */

/** Members' Meetings arrive with their own ticket. */
export type NoticeMeetingType = "board_meeting";

/** The Association's notice settings (D-069, D-079). */
export interface NoticeSettings {
  /** The bylaws' Members' Meeting notice period, in days (L-12). */
  membersMeetingNoticeDays: number;
  /**
   * Whether the bylaws set their own Board Meeting notice rule. It changes the
   * notice checklist (D-079), not the website deadline, which stays a working
   * reading for the Manager to confirm.
   */
  boardMeetingBylawsOwnRule: boolean;
}

export interface NoticeDeadlineInput {
  meetingType: NoticeMeetingType;
  /** The instant the meeting starts. */
  startsAt: Date;
  /** The Association's time zone (D-069). */
  timeZone: string;
  settings: NoticeSettings;
  /** When the Notice is, or would be, published. */
  publishAt: Date;
}

export interface NoticeDeadline {
  /** The last moment the Notice can go on the website on time. */
  websiteDeadline: Date;
  /** Whether publishing at `publishAt` misses it. Late is a warning, never a refusal (D-025). */
  late: boolean;
}

/** "Posted … at least 48 hours in advance of a meeting" (§ 720.303(2)(c)1). */
export const BOARD_MEETING_NOTICE_HOURS = 48;

export function noticeDeadline(input: NoticeDeadlineInput): NoticeDeadline {
  const websiteDeadline = hoursBefore(input.startsAt, BOARD_MEETING_NOTICE_HOURS, input.timeZone);
  // Exactly at the deadline is exactly 48 hours ahead, which is on time.
  return { websiteDeadline, late: input.publishAt.getTime() > websiteDeadline.getTime() };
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
