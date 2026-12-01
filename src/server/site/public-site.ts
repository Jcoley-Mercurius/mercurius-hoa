import type { Database } from "@/server/db/database";
import { siteStatus } from "@/server/associations/site-status";

/** What the Public Site shows of an Association (D-066, D-072). */
export interface PublicSite {
  displayName: string;
  description: string | null;
  demo: boolean;
  firm: {
    name: string;
    address: string | null;
    phone: string | null;
    email: string | null;
  };
}

/**
 * The Public Site an address serves, or null when it serves nothing: no such
 * subdomain, or an Association that hasn't launched or is offline (D-071).
 */
export async function loadPublicSite(database: Database, subdomain: string): Promise<PublicSite | null> {
  const associationId = await database.associationIdForSubdomain(subdomain);
  if (!associationId) return null;

  return database.inAssociation(associationId, async (tx) => {
    if ((await siteStatus(tx, associationId)) !== "live") return null;
    const row = await tx
      .selectFrom("association")
      .select(["displayName", "homepageDescription", "demo", "firmName", "firmAddress", "firmPhone", "firmEmail"])
      .where("id", "=", associationId)
      .executeTakeFirst();
    // Launch requires the display name and firm name, so a live site has both.
    if (!row?.displayName || !row.firmName) return null;
    return {
      displayName: row.displayName,
      description: row.homepageDescription,
      demo: row.demo,
      firm: { name: row.firmName, address: row.firmAddress, phone: row.firmPhone, email: row.firmEmail },
    };
  });
}
