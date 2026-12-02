import { formatClockTime, formatMeetingDate } from "./format";

/** How meetings are named on screen, in the Workspace and on the Public Site. */

export const MEETING_TYPE_NAMES = {
  board_meeting: "Board Meeting",
  members_meeting: "Members' Meeting",
} as const satisfies Record<"board_meeting" | "members_meeting", string>;

/** "Monday, November 23, 2026, 6:30 PM" */
export function meetingWhen(meeting: { meetingDate: string; startTime: string }): string {
  return `${formatMeetingDate(meeting.meetingDate)}, ${formatClockTime(meeting.startTime)}`;
}
