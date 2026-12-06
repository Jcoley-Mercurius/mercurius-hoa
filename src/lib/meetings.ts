import type { NoticePart } from "@/server/notices/content";
import { formatClockTime, formatMeetingDate } from "./format";

/** How meetings are named on screen, in the Workspace and on the Public Site. */

export const MEETING_TYPE_NAMES = {
  board_meeting: "Board Meeting",
  members_meeting: "Members' Meeting",
} as const satisfies Record<"board_meeting" | "members_meeting", string>;

/** A Members' Meeting's kind, as its name begins (D-075). */
export const MEMBERS_MEETING_KIND_NAMES = {
  annual: "Annual",
  special: "Special",
  adjourned: "Adjourned",
} as const;

/**
 * "Board Meeting", or "Board Meeting (Emergency meeting)": an emergency is
 * labelled as one on the Notices Page, never with its reason (D-078). A
 * Members' Meeting is named with its kind: "Annual Members' Meeting".
 */
export function meetingName(meeting: { meetingType: "board_meeting" | "members_meeting"; meetingKind: string }): string {
  const name = MEETING_TYPE_NAMES[meeting.meetingType];
  if (meeting.meetingType === "members_meeting" && Object.hasOwn(MEMBERS_MEETING_KIND_NAMES, meeting.meetingKind)) {
    return `${MEMBERS_MEETING_KIND_NAMES[meeting.meetingKind as keyof typeof MEMBERS_MEETING_KIND_NAMES]} ${name}`;
  }
  return meeting.meetingKind === "emergency" ? `${name} (Emergency meeting)` : name;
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
