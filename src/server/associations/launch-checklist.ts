import { CONDOMINIUM_LAUNCH_LINES, type CondominiumLaunchLine } from "@/lib/condominium-launch-lines";
import { listAssociationDocuments, type ChecklistLine } from "@/server/association-documents/queries";
import { listContracts } from "@/server/contracts/queries";
import type { Database, Tx } from "@/server/db/database";
import { previousWebsiteAddress } from "@/server/reminders/documents";
import type { GoverningChapter } from "./governing-chapter";
import { siteStatus, type SiteStatus } from "./site-status";

/**
 * The launch checklist (D-071, D-099, D-138, D-147). It heads the Workspace
 * while the Public Site and Owner Area aren't live, and only its homepage line
 * stops a launch:
 *
 * - Homepage: the fields a launch requires (D-066, D-071).
 * - Association documents: each § 720.303(4)(b)1 section, or a condominium's
 *   § 718.111(12)(g)2 sections (D-266), as it will stand once everything
 *   uploaded is Published, since nothing can be Published before launch. The
 *   records retention rules are (4)(c), not (4)(b)1, so they are left to the
 *   Reminders that start at launch (S2, D-139).
 * - Contracts: L1, "Current contracts entered (including the management
 *   agreement)", which the Manager ticks (D-099, D-139).
 * - Previous website: recorded with the launch itself, as an address or "none"
 *   (D-147).
 * - A condominium's two lines, which the Manager ticks as L1 (D-269): the
 *   website address entered in the Division online account, and the Board's
 *   notice-location rule. A Chapter 720 Association has neither.
 */
export interface LaunchChecklist {
  siteStatus: SiteStatus;
  /** The homepage fields a launch requires that are empty. Launch is refused while any are. */
  homepageMissing: string[];
  /** The governing chapter, whose catalog the sections are (D-266). */
  chapter: GoverningChapter;
  /** Each (4)(b)1 section, or a condominium's (g)2 sections, as it will stand at launch. */
  sections: ChecklistLine[];
  contracts: {
    /** How many Contracts are entered, for the Manager to judge the line by. */
    entered: number;
    /** The tick, once made. */
    ticked: { recordedAt: Date; recordedByName: string } | null;
  };
  /** The Previous website recorded at the latest launch: an address, "none", or null if not recorded. */
  previousWebsite: string | null;
  /** A condominium's own lines, in order; none for a Chapter 720 Association (D-269). */
  condominiumLines: CondominiumLine[];
  /** How many lines are gaps. None of them stops a launch except the homepage. */
  gaps: number;
}

export interface CondominiumLine {
  line: CondominiumLaunchLine;
  /** The tick, once made. */
  ticked: { recordedAt: Date; recordedByName: string } | null;
}

export async function getLaunchChecklist(
  database: Database,
  associationId: string,
  now: Date,
): Promise<LaunchChecklist | null> {
  const facts = await database.inAssociation(associationId, async (tx) => {
    const homepage = await tx
      .selectFrom("association")
      .select(["displayName", "firmName", "firmPhone", "firmEmail", "governingChapter"])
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
      condominiumLines: homepage.governingChapter === "718" ? await condominiumLines(tx, associationId) : [],
    };
  });
  if (!facts) return null;
  const [{ checklistAtLaunch, chapter }, { contracts }] = await Promise.all([
    listAssociationDocuments(database, associationId, now),
    listContracts(database, associationId, now),
  ]);
  const sections = checklistAtLaunch.filter((line) => line.section !== "retention_rules");
  const gaps =
    facts.homepageMissing.length +
    sections.filter((line) => line.status.kind === "missing" || line.status.kind === "out_of_date").length +
    (facts.ticked ? 0 : 1) +
    facts.condominiumLines.filter((line) => !line.ticked).length;
  return {
    siteStatus: facts.status,
    homepageMissing: facts.homepageMissing,
    chapter,
    sections,
    contracts: { entered: contracts.length, ticked: facts.ticked },
    previousWebsite: facts.previousWebsite,
    condominiumLines: facts.condominiumLines,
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

/** A condominium's two lines, each with its tick once made (D-269). Ask only of a condominium. */
export async function condominiumLines(tx: Tx, associationId: string): Promise<CondominiumLine[]> {
  const ticks = await tx
    .selectFrom("launchCondominiumLineTicked")
    .select(["line", "recordedAt", "recordedByName"])
    .where("associationId", "=", associationId)
    .execute();
  return CONDOMINIUM_LAUNCH_LINES.map((line) => {
    const tick = ticks.find((candidate) => candidate.line === line);
    return { line, ticked: tick ? { recordedAt: tick.recordedAt, recordedByName: tick.recordedByName } : null };
  });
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

/** The launch the site is live from: its latest status event, if that is a launch (D-071). Null otherwise. */
export async function liveLaunch(
  tx: Tx,
  associationId: string,
): Promise<{ id: string; at: Date; previousWebsite: string | null } | null> {
  const latest = await tx
    .selectFrom("siteStatusEvent")
    .select(["id", "change", "occurredAt", "previousWebsite"])
    .where("associationId", "=", associationId)
    .orderBy("occurredAt", "desc")
    .orderBy("sequence", "desc")
    .limit(1)
    .executeTakeFirst();
  return latest?.change === "launched" ? { id: latest.id, at: latest.occurredAt, previousWebsite: latest.previousWebsite } : null;
}

/** L2, "Retire or redirect the previous website", for the launch the site is live from (D-147). */
export interface PreviousWebsiteLine {
  /** The launch's site status event. */
  launchId: string;
  launchedAt: Date;
  /** The previous website's address, as recorded at launch. */
  address: string;
  /** Ticked done, or closed as Not done; null while open. */
  closed:
    | { outcome: "done"; doneOn: string; recordedAt: Date; recordedByName: string }
    | { outcome: "not_done"; reason: string; recordedAt: Date; recordedByName: string }
    | null;
}

/**
 * L2 while the site is live from a launch that recorded a previous website's
 * address. Null before launch, offline, or when that launch recorded none or
 * left it unanswered (D-181).
 */
export async function previousWebsiteLine(tx: Tx, associationId: string): Promise<PreviousWebsiteLine | null> {
  const launch = await liveLaunch(tx, associationId);
  const address = previousWebsiteAddress(launch?.previousWebsite ?? null);
  if (!launch || !address) return null;
  const record = await tx
    .selectFrom("previousWebsiteRetired")
    .select(["doneOn", "notDoneReason", "recordedAt", "recordedByName"])
    .where("siteStatusEventId", "=", launch.id)
    .executeTakeFirst();
  return {
    launchId: launch.id,
    launchedAt: launch.at,
    address,
    closed: !record
      ? null
      : record.doneOn !== null
        ? { outcome: "done", doneOn: record.doneOn, recordedAt: record.recordedAt, recordedByName: record.recordedByName }
        : { outcome: "not_done", reason: record.notDoneReason!, recordedAt: record.recordedAt, recordedByName: record.recordedByName },
  };
}

/** L2 as the Public Site's page shows it, read in its own transaction. */
export async function getPreviousWebsiteLine(database: Database, associationId: string): Promise<PreviousWebsiteLine | null> {
  return database.inAssociation(associationId, (tx) => previousWebsiteLine(tx, associationId));
}
