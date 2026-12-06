import type { Database } from "@/server/db/database";

/** A Board Packet version as the Workspace lists it (D-055). */
export interface BoardPacketVersionView {
  id: string;
  version: number;
  producedAt: Date;
  producedBy: string;
  /** The published Notice version whose agenda it prints. */
  noticeVersion: number;
  fileId: string;
  pageCount: number;
  sizeBytes: number;
}

/** A Notice's Board Packet versions, newest first. */
export async function listBoardPacketVersions(
  database: Database,
  associationId: string,
  noticeId: string,
): Promise<BoardPacketVersionView[]> {
  return database.inAssociation(associationId, async (tx) => {
    const rows = await tx
      .selectFrom("boardPacketVersion")
      .innerJoin("noticeVersion", "noticeVersion.id", "boardPacketVersion.noticeVersionId")
      .innerJoin("storedFile", "storedFile.id", "boardPacketVersion.fileId")
      .select([
        "boardPacketVersion.id",
        "boardPacketVersion.version",
        "boardPacketVersion.producedAt",
        "boardPacketVersion.producerName",
        "noticeVersion.version as noticeVersion",
        "boardPacketVersion.fileId",
        "boardPacketVersion.pageCount",
        "storedFile.sizeBytes",
      ])
      .where("boardPacketVersion.noticeId", "=", noticeId)
      .orderBy("boardPacketVersion.version", "desc")
      .execute();
    return rows.map(({ producerName, sizeBytes, ...row }) => ({
      ...row,
      producedBy: producerName,
      sizeBytes: Number(sizeBytes),
    }));
  });
}
