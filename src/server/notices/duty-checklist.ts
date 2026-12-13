import { wordsFor, type Words } from "@/lib/words";
import type { GoverningChapter } from "@/server/associations/governing-chapter";
import { localInstant } from "@/server/clock/calendar";
import type { Tx } from "@/server/db/database";
import { publishedVersions, withdrawals, type VersionRow } from "./content";
import {
  dutyStatus,
  noticeDuties,
  type DutyLine,
  type DutyRecord,
  type DutySettings,
  type DutyStatus,
  type NoticeDuty,
} from "./duties";

/** A line of a published Notice's checklist, with where it stands (D-079). */
export interface DutyChecklistLine extends DutyLine {
  status: DutyStatus;
}

export interface DutyChecklist {
  lines: DutyChecklistLine[];
  /** The latest published version, which the lines are worked out from. */
  latest: VersionRow;
  withdrawn: boolean;
  timeZone: string;
  /** Chapter 720 or 718: a condominium's affidavit is Published as it is uploaded (D-275). */
  governingChapter: GoverningChapter;
}

/**
 * A Notice's notice duty checklist as it stands at `now`: worked out from its
 * latest published version and the Association's notice settings as they are
 * now (D-131), with what the Manager has recorded against each line. Null while
 * the Notice is a draft: the checklist starts at Publish.
 */
export async function loadDutyChecklist(
  tx: Tx,
  associationId: string,
  noticeId: string,
  now: Date,
): Promise<DutyChecklist | null> {
  const latest = ((await publishedVersions(tx, associationId, noticeId)).get(noticeId) ?? []).at(-1);
  if (!latest) return null;
  const { timeZone, settings, words } = await dutySettingsOf(tx, associationId);
  const records = await dutyRecords(tx, associationId, noticeId);
  const firstAffidavit = (await firstAffidavits(tx, associationId, noticeId)).get(noticeId) ?? null;
  return {
    lines: checklistLines(latest, {
      timeZone,
      settings,
      words,
      records: records.get(noticeId),
      affidavitUploadedAt: firstAffidavit,
      now,
    }),
    latest,
    withdrawn: (await withdrawals(tx, associationId, noticeId)).has(noticeId),
    timeZone,
    governingChapter: settings.governingChapter,
  };
}

/** The Association's time zone, notice settings and words, as the checklist reads them now (D-131). */
export async function dutySettingsOf(
  tx: Tx,
  associationId: string,
): Promise<{ timeZone: string; settings: DutySettings; words: Words }> {
  const association = await tx
    .selectFrom("association")
    .select([
      "timeZone",
      "governingChapter",
      "membersMeetingNoticeDays",
      "membersMeetingBylawsOwnRule",
      "boardMeetingBylawsOwnRule",
      "boardMeetingBylawsRuleSummary",
      "websiteNoticeRuleAdoptedOn",
    ])
    .where("id", "=", associationId)
    .executeTakeFirstOrThrow();
  const governingChapter = association.governingChapter as GoverningChapter;
  return {
    timeZone: association.timeZone,
    words: wordsFor(governingChapter),
    settings: {
      governingChapter,
      membersMeetingNoticeDays: association.membersMeetingNoticeDays,
      membersMeetingBylawsOwnRule: association.membersMeetingBylawsOwnRule,
      boardMeetingBylawsRule: association.boardMeetingBylawsOwnRule ? association.boardMeetingBylawsRuleSummary : null,
      websiteNoticeRuleAdopted: association.websiteNoticeRuleAdoptedOn !== null,
    },
  };
}

/** What the Manager has recorded against each checklist line, by Notice id (or for one Notice). */
export async function dutyRecords(
  tx: Tx,
  associationId: string,
  noticeId?: string,
): Promise<Map<string, Map<NoticeDuty, DutyRecord>>> {
  let query = tx
    .selectFrom("noticeDutyRecord")
    .select(["noticeId", "duty", "doneOn", "notDoneReason", "noticeVersion", "recordedAt", "recordedByName"])
    .where("associationId", "=", associationId);
  if (noticeId) query = query.where("noticeId", "=", noticeId);
  const byNotice = new Map<string, Map<NoticeDuty, DutyRecord>>();
  for (const row of await query.execute()) {
    const record: DutyRecord =
      row.doneOn !== null
        ? { outcome: "done", doneOn: row.doneOn, recordedAt: row.recordedAt, recordedBy: row.recordedByName, noticeVersion: row.noticeVersion }
        : { outcome: "not_done", reason: row.notDoneReason!, recordedAt: row.recordedAt, recordedBy: row.recordedByName, noticeVersion: row.noticeVersion };
    byNotice.set(row.noticeId, (byNotice.get(row.noticeId) ?? new Map()).set(row.duty, record));
  }
  return byNotice;
}

/** When each Notice's first affidavit was uploaded, which meets its affidavit line (L-15), by Notice id. */
export async function firstAffidavits(tx: Tx, associationId: string, noticeId?: string): Promise<Map<string, Date>> {
  let query = tx
    .selectFrom("noticeAffidavit")
    .select(["noticeId", "uploadedAt"])
    .where("associationId", "=", associationId)
    .where("version", "=", 1);
  if (noticeId) query = query.where("noticeId", "=", noticeId);
  return new Map((await query.execute()).map((row) => [row.noticeId, row.uploadedAt]));
}

/** A published Notice's checklist lines, each with where it stands at `now`. */
export function checklistLines(
  latest: VersionRow,
  input: {
    timeZone: string;
    settings: DutySettings;
    words: Words;
    records: ReadonlyMap<NoticeDuty, DutyRecord> | undefined;
    affidavitUploadedAt: Date | null;
    now: Date;
  },
): DutyChecklistLine[] {
  const { content } = latest;
  const { timeZone, settings, words, records, affidavitUploadedAt, now } = input;
  const lines = noticeDuties(
    { ...content, startsAt: localInstant(content.meetingDate, content.startTime, timeZone) },
    settings,
    timeZone,
    words,
  );
  return lines.map((line) => ({ ...line, status: dutyStatus(line, records?.get(line.duty), { now, affidavitUploadedAt }) }));
}
