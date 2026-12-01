import type { Tx } from "@/server/db/database";

/**
 * Whether an Association's Public Site and Owner Area are live (D-071). The
 * status is the latest launch or offline event; events are never changed.
 */
export type SiteStatus = "not_launched" | "live" | "offline";

export async function siteStatus(tx: Tx, associationId: string): Promise<SiteStatus> {
  const latest = await tx
    .selectFrom("siteStatusEvent")
    .select("change")
    .where("associationId", "=", associationId)
    .orderBy("occurredAt", "desc")
    .orderBy("sequence", "desc")
    .limit(1)
    .executeTakeFirst();
  if (!latest) return "not_launched";
  return latest.change === "launched" ? "live" : "offline";
}
