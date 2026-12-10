import type { Tx } from "@/server/db/database";

/**
 * An upcoming meeting already noticed on the previous website (D-144): when the
 * Manager recorded it was first posted there, with optional evidence. Each
 * record is an insert-only version; the latest counts. The evidence is an
 * Official Record kept in the Workspace and never Published (D-092).
 */

export interface PreviousWebsitePosting {
  version: number;
  /** When the meeting was first posted on the previous website, as recorded. */
  firstPostedAt: Date;
  /** A screenshot or PDF, served only to the Association's Managers; null without one. */
  evidence: { fileId: string; fileName: string | null } | null;
  recordedAt: Date;
  recorder: { id: string; name: string };
}

/** Every record of an earlier posting on the previous website, oldest first, by Notice id. */
export async function previousWebsitePostings(
  tx: Tx,
  associationId: string,
  noticeId?: string,
): Promise<Map<string, PreviousWebsitePosting[]>> {
  let query = tx
    .selectFrom("noticePreviousPosting")
    .leftJoin("storedFile", "storedFile.id", "noticePreviousPosting.evidenceFileId")
    .select([
      "noticePreviousPosting.noticeId",
      "noticePreviousPosting.version",
      "noticePreviousPosting.firstPostedAt",
      "noticePreviousPosting.evidenceFileId",
      "storedFile.fileName",
      "noticePreviousPosting.recordedAt",
      "noticePreviousPosting.recorderId",
      "noticePreviousPosting.recorderName",
    ])
    .where("noticePreviousPosting.associationId", "=", associationId)
    .orderBy("noticePreviousPosting.version");
  if (noticeId) query = query.where("noticePreviousPosting.noticeId", "=", noticeId);
  const byNotice = new Map<string, PreviousWebsitePosting[]>();
  for (const row of await query.execute()) {
    const posting: PreviousWebsitePosting = {
      version: row.version,
      firstPostedAt: row.firstPostedAt,
      evidence: row.evidenceFileId ? { fileId: row.evidenceFileId, fileName: row.fileName } : null,
      recordedAt: row.recordedAt,
      recorder: { id: row.recorderId, name: row.recorderName },
    };
    byNotice.set(row.noticeId, [...(byNotice.get(row.noticeId) ?? []), posting]);
  }
  return byNotice;
}

/** When the meeting was first posted on the previous website, by its latest record; null without one. */
export function firstPostedOnPreviousWebsite(postings: readonly PreviousWebsitePosting[] | undefined): Date | null {
  return postings?.at(-1)?.firstPostedAt ?? null;
}
