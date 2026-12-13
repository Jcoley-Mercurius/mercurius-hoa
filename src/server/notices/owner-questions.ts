import type { AgendaItemKind, MeetingKind, MeetingType } from "@/server/db/schema.generated";
import type { GoverningChapter } from "@/server/associations/governing-chapter";
import { rosterParcelCount } from "@/server/associations/roster-count";
import type { Tx } from "@/server/db/database";
import { publishedVersions, withdrawals } from "./content";
import { ownerQuestionsWarning, quarterlyMeetingsApply, type Quarter } from "./quarterly";

/**
 * The owner-questions warning for a Notice as it would be published now
 * (D-267): the quarter with no Owner questions item, or null. It reads the
 * Association's chapter and count, and every other published Notice not
 * withdrawn. A warning only: nothing waits on it.
 */
export async function ownerQuestionsWarningFor(
  tx: Tx,
  associationId: string,
  notice: {
    id: string;
    meetingType: MeetingType;
    meetingKind: MeetingKind;
    meetingDate: string;
    agenda: readonly { kind: AgendaItemKind }[];
  },
): Promise<Quarter | null> {
  const association = await tx
    .selectFrom("association")
    .select(["governingChapter", "declaredParcelCount"])
    .where("id", "=", associationId)
    .executeTakeFirstOrThrow();
  const chapter = association.governingChapter as GoverningChapter;
  if (chapter !== "718" || notice.meetingType !== "board_meeting") return null;
  const applies = quarterlyMeetingsApply(chapter, {
    declared: association.declaredParcelCount,
    onRoster: await rosterParcelCount(tx, associationId),
  });
  const [versions, withdrawn] = await Promise.all([publishedVersions(tx, associationId), withdrawals(tx, associationId)]);
  const others = [...versions]
    .filter(([noticeId]) => !withdrawn.has(noticeId))
    .flatMap(([noticeId, rows]) => {
      const latest = rows.at(-1);
      return latest
        ? [
            {
              noticeId,
              meetingType: latest.content.meetingType,
              meetingDate: latest.content.meetingDate,
              agendaKinds: latest.content.agenda.map((item) => item.kind),
            },
          ]
        : [];
    });
  return ownerQuestionsWarning({
    applies,
    notice: { ...notice, agendaKinds: notice.agenda.map((item) => item.kind) },
    others,
  });
}
