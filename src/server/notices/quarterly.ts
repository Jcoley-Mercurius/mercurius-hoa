import { calendarDate } from "@/lib/calendar-date";
import type { AgendaItemKind, MeetingKind, MeetingType } from "@/server/db/schema.generated";
import type { GoverningChapter } from "@/server/associations/governing-chapter";

/**
 * The quarterly Board Meeting rule (D-267), pure. "In a residential condominium
 * association of more than 10 units, the board of administration shall meet at
 * least once each quarter. At least four times each year, the meeting agenda
 * must include an opportunity for members to ask questions of the board"
 * (§ 718.112(2)(c)).
 *
 * - A condominium of more than 10 units gets a Reminder for a quarter with no
 *   noticed Board Meeting (N7).
 * - Publishing a regular Board Meeting Notice with no Owner questions item warns
 *   when no other Board Meeting noticed in its quarter has one.
 *
 * Neither ever blocks. A quarter is a calendar quarter, January to March and so
 * on (L-45). The declared count drives it, and the Roster count stands in until
 * one is declared, as for the website note (D-259).
 */

/** "More than 10 units" (§ 718.112(2)(c)). */
export const QUARTERLY_MEETINGS_ABOVE_UNITS = 10;

export interface Quarter {
  /** Such as "2027-Q1": names the quarter on a Reminder. */
  id: string;
  /** YYYY-MM-DD, on the Association's calendar. */
  firstDay: string;
  lastDay: string;
  /** Such as "January to March 2027". */
  name: string;
}

const QUARTER_NAMES = ["January to March", "April to June", "July to September", "October to December"] as const;

/** The calendar quarter a date falls in. */
export function quarterOf(date: string): Quarter {
  const year = Number(date.slice(0, 4));
  return quarter(year, Math.floor((Number(date.slice(5, 7)) - 1) / 3));
}

/** The quarter before. */
export function previousQuarter(of: Quarter): Quarter {
  const year = Number(of.firstDay.slice(0, 4));
  const index = Math.floor((Number(of.firstDay.slice(5, 7)) - 1) / 3);
  return index === 0 ? quarter(year - 1, 3) : quarter(year, index - 1);
}

function quarter(year: number, index: number): Quarter {
  const firstMonth = index * 3 + 1;
  const lastMonth = firstMonth + 2;
  // Day 0 of the next month is the last day of this one.
  const lastDay = new Date(Date.UTC(year, lastMonth, 0)).getUTCDate();
  return {
    id: `${year}-Q${index + 1}`,
    firstDay: calendarDate(year, firstMonth, 1),
    lastDay: calendarDate(year, lastMonth, lastDay),
    name: `${QUARTER_NAMES[index]} ${year}`,
  };
}

/** Whether the quarterly rule applies: a condominium of more than 10 units. */
export function quarterlyMeetingsApply(
  chapter: GoverningChapter,
  counts: { declared: number | null; onRoster: number | null },
): boolean {
  const count = counts.declared ?? counts.onRoster;
  return chapter === "718" && count !== null && count > QUARTERLY_MEETINGS_ABOVE_UNITS;
}

/** A Board Meeting as a published Notice, not withdrawn, describes it. */
export interface NoticedBoardMeeting {
  noticeId: string;
  meetingType: MeetingType;
  /** YYYY-MM-DD. */
  meetingDate: string;
  agendaKinds: readonly AgendaItemKind[];
}

/** Whether a Board Meeting is noticed for a day in the quarter. */
export function boardMeetingNoticedIn(
  quarter: Quarter,
  meetings: readonly Pick<NoticedBoardMeeting, "meetingType" | "meetingDate">[],
): boolean {
  return meetings.some((meeting) => meeting.meetingType === "board_meeting" && inQuarter(quarter, meeting.meetingDate));
}

/**
 * Whether publishing this Notice warns that its quarter has no Owner questions
 * item (D-267): a regular Board Meeting of a condominium the rule applies to,
 * with none on its agenda, and none on any other Board Meeting noticed in its
 * quarter. An emergency is left out: its agenda is the emergency.
 */
export function ownerQuestionsWarning(input: {
  applies: boolean;
  notice: { id: string; meetingType: MeetingType; meetingKind: MeetingKind; meetingDate: string; agendaKinds: readonly AgendaItemKind[] };
  /** Every published Notice not withdrawn. */
  others: readonly NoticedBoardMeeting[];
}): Quarter | null {
  const { applies, notice, others } = input;
  if (!applies || notice.meetingType !== "board_meeting" || notice.meetingKind === "emergency") return null;
  if (notice.agendaKinds.includes("owner_questions")) return null;
  const quarter = quarterOf(notice.meetingDate);
  const covered = others.some(
    (other) =>
      other.noticeId !== notice.id &&
      other.meetingType === "board_meeting" &&
      inQuarter(quarter, other.meetingDate) &&
      other.agendaKinds.includes("owner_questions"),
  );
  return covered ? null : quarter;
}

function inQuarter(quarter: Quarter, date: string): boolean {
  return date >= quarter.firstDay && date <= quarter.lastDay;
}
