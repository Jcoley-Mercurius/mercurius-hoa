import { wordsFor, type Words } from "@/lib/words";
import type { Tx } from "@/server/db/database";
import type { GoverningChapter } from "./governing-chapter";

/** The words an Association's copy uses, from its governing chapter (D-257). */
export async function associationWords(tx: Tx, associationId: string): Promise<Words> {
  const row = await tx
    .selectFrom("association")
    .select("governingChapter")
    .where("id", "=", associationId)
    .executeTakeFirstOrThrow();
  return wordsFor(row.governingChapter as GoverningChapter);
}
