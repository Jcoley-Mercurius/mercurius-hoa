import { listAssociationDocuments, type ChecklistLine } from "@/server/association-documents/queries";
import { listContracts } from "@/server/contracts/queries";
import type { Database, Tx } from "@/server/db/database";
import { siteStatus, type SiteStatus } from "./site-status";

/**
 * The launch checklist (D-071, D-099, D-138, D-147). It heads the Workspace
 * while the Public Site and Owner Area aren't live, and only its homepage line
 * stops a launch:
 *
 * - Homepage: the fields a launch requires (D-066, D-071).
 * - Association documents: each § 720.303(4)(b)1 section as it will stand once
 *   everything uploaded is Published, since nothing can be Published before
 *   launch. The records retention rules are (4)(c), not (4)(b)1, so they are
 *   left to the Reminders that start at launch (S2, D-139).
 * - Contracts: L1, "Current contracts entered (including the management
 *   agreement)", which the Manager ticks (D-099, D-139).
 * - Previous website: recorded with the launch itself, as an address or "none"
 *   (D-147).
 */
export interface LaunchChecklist {
  siteStatus: SiteStatus;
  /** The homepage fields a launch requires that are empty. Launch is refused while any are. */
  homepageMissing: string[];
  /** Each (4)(b)1 section as it will stand at launch. */
  sections: ChecklistLine[];
  contracts: {
    /** How many Contracts are entered, for the Manager to judge the line by. */
    entered: number;
    /** The tick, once made. */
    ticked: { recordedAt: Date; recordedByName: string } | null;
  };
  /** The Previous website recorded at the latest launch: an address, "none", or null if not recorded. */
  previousWebsite: string | null;
  /** How many lines are gaps. None of them stops a launch except the homepage. */
  gaps: number;
}

export async function getLaunchChecklist(
  database: Database,
  associationId: string,
  now: Date,
): Promise<LaunchChecklist | null> {
  const facts = await database.inAssociation(associationId, async (tx) => {
    const homepage = await tx
      .selectFrom("association")
      .select(["displayName", "firmName", "firmPhone", "firmEmail"])
      .where("id", "=", associationId)
      .executeTakeFirst();
    if (!homepage) return null;
    const launch = await tx
      .selectFrom("siteStatusEvent")
      .select("previousWebsite")
      .where("associationId", "=", associationId)
      .where("change", "=", "launched")
      .orderBy("occurredAt", "desc")
      .orderBy("sequence", "desc")
      .limit(1)
      .executeTakeFirst();
    return {
      homepageMissing: missingHomepageFields(homepage),
      status: await siteStatus(tx, associationId),
      previousWebsite: launch?.previousWebsite ?? null,
      ticked: (await contractsTicked(tx, associationId)) ?? null,
    };
  });
  if (!facts) return null;
  const [{ checklistAtLaunch }, { contracts }] = await Promise.all([
    listAssociationDocuments(database, associationId, now),
    listContracts(database, associationId, now),
  ]);
  const sections = checklistAtLaunch.filter((line) => line.section !== "retention_rules");
  const gaps =
    facts.homepageMissing.length +
    sections.filter((line) => line.status.kind === "missing" || line.status.kind === "out_of_date").length +
    (facts.ticked ? 0 : 1);
  return {
    siteStatus: facts.status,
    homepageMissing: facts.homepageMissing,
    sections,
    contracts: { entered: contracts.length, ticked: facts.ticked },
    previousWebsite: facts.previousWebsite,
    gaps,
  };
}

/** The tick on the contracts line (L1), if made. */
export async function contractsTicked(
  tx: Tx,
  associationId: string,
): Promise<{ recordedAt: Date; recordedByName: string } | undefined> {
  return tx
    .selectFrom("launchContractsTicked")
    .select(["recordedAt", "recordedByName"])
    .where("associationId", "=", associationId)
    .executeTakeFirst();
}

/** The homepage fields a launch requires (D-071) that are empty. */
export function missingHomepageFields(homepage: {
  displayName: string | null;
  firmName: string | null;
  firmPhone: string | null;
  firmEmail: string | null;
}): string[] {
  return [
    !homepage.displayName && "the name on the website",
    !homepage.firmName && "the Management Firm's name",
    !homepage.firmPhone && !homepage.firmEmail && "a Management Firm telephone or e-mail",
  ].filter((field): field is string => Boolean(field));
}
