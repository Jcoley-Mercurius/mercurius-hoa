import type { NoticePart } from "@/server/notices/content";
import { formatClockTime, formatMeetingDate } from "./format";
import type { Words } from "./words";

/** How meetings are named on screen, in the Workspace and on the Public Site. */

/** "Board Meeting", or the chapter's word for a Members' Meeting (D-257). */
export function meetingTypeName(meetingType: "board_meeting" | "members_meeting", words: Words): string {
  return meetingType === "members_meeting" ? words.membersMeeting : "Board Meeting";
}

/** A Members' Meeting's kind, as its name begins (D-075). */
export const MEMBERS_MEETING_KIND_NAMES = {
  annual: "Annual",
  special: "Special",
  adjourned: "Adjourned",
} as const;

/**
 * "Board Meeting", or "Board Meeting (Emergency meeting)": an emergency is
 * labelled as one on the Notices Page, never with its reason (D-078). A
 * Members' Meeting is named with its kind: "Annual Members' Meeting", or
 * "Annual Unit Owners' Meeting" in a condominium.
 */
export function meetingName(
  meeting: { meetingType: "board_meeting" | "members_meeting"; meetingKind: string },
  words: Words,
): string {
  const name = meetingTypeName(meeting.meetingType, words);
  if (meeting.meetingType === "members_meeting" && Object.hasOwn(MEMBERS_MEETING_KIND_NAMES, meeting.meetingKind)) {
    return `${MEMBERS_MEETING_KIND_NAMES[meeting.meetingKind as keyof typeof MEMBERS_MEETING_KIND_NAMES]} ${name}`;
  }
  return meeting.meetingKind === "emergency" ? `${name} (Emergency meeting)` : name;
}

/** A Board Meeting's name, the same in every chapter: "Board Meeting (Emergency meeting)". */
export function boardMeetingName(meetingKind: string): string {
  return meetingKind === "emergency" ? "Board Meeting (Emergency meeting)" : "Board Meeting";
}

/** "Monday, November 23, 2026, 6:30 PM" */
export function meetingWhen(meeting: { meetingDate: string; startTime: string }): string {
  return `${formatMeetingDate(meeting.meetingDate)}, ${formatClockTime(meeting.startTime)}`;
}

/** The parts of a Notice a correction can change, as the Workspace names them (D-081). */
export const NOTICE_PART_NAMES = {
  meetingKind: "kind of meeting",
  purposes: "purposes",
  adjournedFrom: "adjourned meeting",
  announcedBeforeAdjournment: "announcement before adjournment",
  meetingDate: "date",
  startTime: "start time",
  place: "place",
  videoConference: "video conference",
  meetingLink: "meeting link",
  conferencePhone: "conference telephone number",
  remoteJoining: "remote-joining details",
  otherInformation: "other information",
  agenda: "agenda",
  relatedNotice: "related Notice",
} as const satisfies Record<NoticePart, string>;

/** "date, place and agenda" */
export function listParts(parts: NoticePart[]): string {
  const names = parts.map((part) => NOTICE_PART_NAMES[part]);
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}
