import { localInstant } from "@/server/clock/calendar";
import type { Tx } from "@/server/db/database";
import { publishedVersions, withdrawals, type VersionRow } from "./content";
import { dutyStatus, noticeDuties, type DutyLine, type DutyRecord, type DutyStatus, type NoticeDuty } from "./duties";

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
  const association = await tx
    .selectFrom("association")
    .select([
      "timeZone",
      "membersMeetingNoticeDays",
      "membersMeetingBylawsOwnRule",
      "boardMeetingBylawsOwnRule",
      "boardMeetingBylawsRuleSummary",
      "websiteNoticeRuleAdoptedOn",
    ])
    .where("id", "=", associationId)
    .executeTakeFirstOrThrow();
  const { content } = latest;
  const lines = noticeDuties(
    { ...content, startsAt: localInstant(content.meetingDate, content.startTime, association.timeZone) },
    {
      membersMeetingNoticeDays: association.membersMeetingNoticeDays,
      membersMeetingBylawsOwnRule: association.membersMeetingBylawsOwnRule,
      boardMeetingBylawsRule: association.boardMeetingBylawsOwnRule ? association.boardMeetingBylawsRuleSummary : null,
      websiteNoticeRuleAdopted: association.websiteNoticeRuleAdoptedOn !== null,
    },
    association.timeZone,
  );

  const records = new Map<NoticeDuty, DutyRecord>(
    (
      await tx
        .selectFrom("noticeDutyRecord")
        .select(["duty", "doneOn", "notDoneReason", "noticeVersion", "recordedAt", "recordedByName"])
        .where("noticeId", "=", noticeId)
        .execute()
    ).map((row) => [
      row.duty,
      row.doneOn !== null
        ? { outcome: "done", doneOn: row.doneOn, recordedAt: row.recordedAt, recordedBy: row.recordedByName, noticeVersion: row.noticeVersion }
        : { outcome: "not_done", reason: row.notDoneReason!, recordedAt: row.recordedAt, recordedBy: row.recordedByName, noticeVersion: row.noticeVersion },
    ]),
  );
  const firstAffidavit = await tx
    .selectFrom("noticeAffidavit")
    .select("uploadedAt")
    .where("noticeId", "=", noticeId)
    .orderBy("version")
    .limit(1)
    .executeTakeFirst();

  return {
    lines: lines.map((line) => ({
      ...line,
      status: dutyStatus(line, records.get(line.duty), { now, affidavitUploadedAt: firstAffidavit?.uploadedAt ?? null }),
    })),
    latest,
    withdrawn: (await withdrawals(tx, associationId, noticeId)).has(noticeId),
    timeZone: association.timeZone,
  };
}
