import { CONTRACT_FLAGS, type ContractFlags } from "@/lib/contracts";
import type { UploadSection } from "@/lib/association-documents";
import { localDate } from "@/server/clock/calendar";
import type { Database, Tx } from "@/server/db/database";
import type { FileStore, StoredFile } from "@/server/files/file-store";
import { isShown } from "./visibility";

/**
 * The executory-contracts list of the Owner Area (D-047, D-086; § 720.303(4)(b)1.e):
 * every Contract from its start date to its end date, or with "No fixed end
 * date", showing the party, subject, start, end, whether the Board may cancel
 * on 30 days' notice, and a link to its document when it is Published.
 *
 * Never shown, and never selected here: any value (D-086; L-4), the signed file,
 * who published or authorised the document (D-010), or the accessibility check
 * (D-159). A Contract flagged j or k is listed in that section of the
 * Association documents too (D-096).
 */

export interface OwnerContract extends ContractFlags {
  contractId: string;
  party: string;
  subject: string;
  /** YYYY-MM-DD. */
  startsOn: string;
  /** YYYY-MM-DD, or null: "No fixed end date". */
  endsOn: string | null;
  thirtyDayCancellation: boolean;
  /** Its latest Published document, or null when none is. */
  document: { publicationId: string; postedOn: string; sizeBytes: number } | null;
}

/** The Contracts owners see today, by party then subject. */
export async function ownerContracts(database: Database, associationId: string, now: Date): Promise<OwnerContract[]> {
  return database.inAssociation(associationId, (tx) => contractsShown(tx, associationId, now));
}

/** The Contracts flagged for a j or k section that owners see today (D-096). */
export function flaggedFor(contracts: readonly OwnerContract[], section: UploadSection): OwnerContract[] {
  return contracts.filter((contract) => CONTRACT_FLAGS.some((entry) => entry.section === section && contract[entry.flag]));
}

export async function contractsShown(tx: Tx, associationId: string, now: Date): Promise<OwnerContract[]> {
  const { timeZone } = await tx.selectFrom("association").select("timeZone").where("id", "=", associationId).executeTakeFirstOrThrow();
  const today = localDate(now, timeZone);

  // Explicit columns: never the value (L-4) or the signed file.
  const versions = await tx
    .selectFrom("contractVersion")
    .select([
      "contractId",
      "version",
      "party",
      "subject",
      "startsOn",
      "endsOn",
      "thirtyDayCancellation",
      "directorOfficerInterest",
      "conflictOfInterest",
    ])
    .orderBy("version", "desc")
    .execute();
  const publications = await tx
    .selectFrom("contractPublication")
    .innerJoin("storedFile", "storedFile.id", "contractPublication.postedFileId")
    .select(["contractPublication.id", "contractPublication.contractId", "contractPublication.publishedAt", "storedFile.sizeBytes"])
    .orderBy("contractPublication.publishedAt", "desc")
    // Ties (two Publishes in the same instant) go to the later signed file: the renewal's.
    .orderBy(
      (eb) =>
        eb
          .selectFrom("contractVersion")
          .select((v) => v.fn.min("contractVersion.version").as("version"))
          .whereRef("contractVersion.contractId", "=", "contractPublication.contractId")
          .whereRef("contractVersion.signedFileId", "=", "contractPublication.signedFileId"),
      "desc",
    )
    .execute();

  const latest = new Map<string, (typeof versions)[number]>();
  for (const version of versions) if (!latest.has(version.contractId)) latest.set(version.contractId, version);
  return [...latest.values()]
    .filter((contract) => isShown({ kind: "contract", startsOn: contract.startsOn, endsOn: contract.endsOn }, today))
    .map((contract): OwnerContract => {
      const publication = publications.find((row) => row.contractId === contract.contractId);
      return {
        contractId: contract.contractId,
        party: contract.party,
        subject: contract.subject,
        startsOn: contract.startsOn,
        endsOn: contract.endsOn,
        thirtyDayCancellation: contract.thirtyDayCancellation,
        directorOfficerInterest: contract.directorOfficerInterest,
        conflictOfInterest: contract.conflictOfInterest,
        document: publication
          ? {
              publicationId: publication.id,
              postedOn: localDate(new Date(publication.publishedAt), timeZone),
              sizeBytes: Number(publication.sizeBytes),
            }
          : null,
      };
    })
    .toSorted((a, b) => a.party.localeCompare(b.party) || a.subject.localeCompare(b.subject));
}

/**
 * A Contract document's posted copy, for an owner to download: only the latest
 * Published one of a Contract on the list today; null for anything else.
 */
export async function ownerContractFile(
  database: Database,
  files: FileStore,
  associationId: string,
  publicationId: string,
  now: Date,
): Promise<{ file: StoredFile; bytes: Uint8Array } | null> {
  if (!/^[0-9a-f-]{36}$/.test(publicationId)) return null;
  return database.inAssociation(associationId, async (tx) => {
    const shown = (await contractsShown(tx, associationId, now)).find(
      (contract) => contract.document?.publicationId === publicationId,
    );
    if (!shown) return null;
    const publication = await tx
      .selectFrom("contractPublication")
      .select("postedFileId")
      .where("id", "=", publicationId)
      .executeTakeFirstOrThrow();
    return files.read(tx, publication.postedFileId);
  });
}
