import type { Words } from "@/lib/words";

/**
 * What each Association record field is called on screen, so the forms and the
 * change history name it the same way.
 */
export const RECORD_FIELD_LABELS = {
  legalName: "Legal name",
  displayName: "Name on the website",
  county: "County",
  timeZone: "Time zone",
  fiscalYearStartMonth: "First month of the fiscal year",
  containsTimeshareUnits: "Contains timeshare units",
  firmName: "Management Firm name",
  firmAddress: "Management Firm address",
  firmPhone: "Management Firm telephone",
  firmEmail: "Management Firm e-mail",
  homepageDescription: "Description",
  boardMeetingBylawsOwnRule: "Bylaws set their own Board Meeting notice rule",
  boardMeetingBylawsRuleSummary: "Summary of the bylaws' Board Meeting notice rule",
  websiteNoticeRuleAdoptedOn: "Website-notice rule adopted",
  financialReportBylawsMonth: "Bylaws' financial report date",
  financialReportBylawsDay: "Bylaws' financial report date",
  longerRetentionYears: "Longer retention",
  digestEmail: "Weekday e-mail to Managers",
} as const satisfies Record<string, string>;

/** The labels of the fields named in the chapter's words (D-257). */
export function chapterFieldLabels(words: Words) {
  return {
    declaredParcelCount: `Declared ${words.parcel.toLowerCase()} count`,
    membersMeetingNoticeDays: `${words.membersMeeting} notice period`,
    membersMeetingBylawsOwnRule: `Bylaws set their own ${words.membersMeeting} notice rule`,
  } as const satisfies Record<string, string>;
}

/** A field's label, or the field's own name if it has none. */
export function recordFieldLabel(field: string, words: Words): string {
  const labels: Record<string, string | undefined> = { ...RECORD_FIELD_LABELS, ...chapterFieldLabels(words) };
  return labels[field] ?? field;
}

export const TIME_ZONE_OPTIONS = [
  { value: "America/New_York", label: "Eastern (most of Florida)" },
  { value: "America/Chicago", label: "Central (west of the Apalachicola River)" },
] as const;
