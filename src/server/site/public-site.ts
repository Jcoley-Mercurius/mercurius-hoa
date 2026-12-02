import type { Database, Tx } from "@/server/db/database";
import { siteStatus } from "@/server/associations/site-status";
import type { FileStore, StoredFile } from "@/server/files/file-store";

/** What the Public Site shows of an Association (D-066, D-072). */
export interface PublicSite {
  displayName: string;
  description: string | null;
  /** The homepage photo, served at /photo/<fileId>, with what a screen reader says in its place. */
  photo: { fileId: string; altText: string } | null;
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
    const row = await liveHomepage(tx, associationId);
    // Launch requires the name on the website and firm name, so a live site has both.
    if (!row?.displayName || !row.firmName) return null;
    return {
      displayName: row.displayName,
      description: row.homepageDescription,
      photo:
        row.homepagePhotoFileId && row.homepagePhotoAltText
          ? { fileId: row.homepagePhotoFileId, altText: row.homepagePhotoAltText }
          : null,
      demo: row.demo,
      firm: { name: row.firmName, address: row.firmAddress, phone: row.firmPhone, email: row.firmEmail },
    };
  });
}

/**
 * The homepage photo an address serves: only the current photo of a live site,
 * so a replaced photo or a site taken offline serves nothing.
 */
export async function loadPublicPhoto(
  database: Database,
  files: FileStore,
  subdomain: string,
  fileId: string,
): Promise<{ file: StoredFile; bytes: Uint8Array } | null> {
  const associationId = await database.associationIdForSubdomain(subdomain);
  if (!associationId) return null;
  return database.inAssociation(associationId, async (tx) => {
    const row = await liveHomepage(tx, associationId);
    if (!row?.homepagePhotoFileId || row.homepagePhotoFileId !== fileId) return null;
    return files.read(tx, fileId);
  });
}

async function liveHomepage(tx: Tx, associationId: string) {
  if ((await siteStatus(tx, associationId)) !== "live") return null;
  return tx
    .selectFrom("association")
    .select([
      "displayName",
      "homepageDescription",
      "homepagePhotoFileId",
      "homepagePhotoAltText",
      "demo",
      "firmName",
      "firmAddress",
      "firmPhone",
      "firmEmail",
    ])
    .where("id", "=", associationId)
    .executeTakeFirst();
}
