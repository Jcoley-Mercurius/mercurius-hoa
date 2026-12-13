import type { Database } from "@/server/db/database";
import type { ActorKind } from "@/server/commands/command";
import type { Json } from "@/server/db/schema.generated";
import type { GoverningChapter } from "./governing-chapter";
import { siteStatus, type SiteStatus } from "./site-status";

export interface AssociationRecord {
  id: string;
  createdAt: Date;
  subdomain: string;
  demo: boolean;
  legalName: string;
  displayName: string | null;
  county: string;
  timeZone: string;
  fiscalYearStartMonth: number;
  /** Set by Mercurius Staff at setup (D-258). */
  governingChapter: GoverningChapter;
  declaredParcelCount: number | null;
  /** Whether the condominium contains timeshare units; always false for Chapter 720 (D-258). */
  containsTimeshareUnits: boolean;
  firmName: string | null;
  firmAddress: string | null;
  firmPhone: string | null;
  firmEmail: string | null;
  homepageDescription: string | null;
  membersMeetingNoticeDays: number;
  membersMeetingBylawsOwnRule: boolean;
  boardMeetingBylawsOwnRule: boolean;
  boardMeetingBylawsRuleSummary: string | null;
  websiteNoticeRuleAdoptedOn: string | null;
  /** The bylaws' annual financial-report date, or null for 90 days after the fiscal year (D-094). */
  financialReportBylawsDate: { month: number; day: number } | null;
  longerRetentionYears: number | null;
  /** Whether the Managers get the weekday digest e-mail (D-137). */
  digestEmail: boolean;
  /** The homepage photo, or null (D-066). */
  homepagePhoto: { fileId: string; altText: string } | null;
  /** Each fiscal year's budget, newest year first: the latest figure, then earlier ones, newest first. */
  budgets: BudgetYear[];
  /** Parcels on the Roster, or null while there is no Roster: none was ever recorded (D-070). */
  rosterParcelCount: number | null;
  siteStatus: SiteStatus;
  /** The Previous website recorded at the latest launch: an address, "none", or null if not recorded. */
  previousWebsite: string | null;
}

export interface BudgetFigure {
  amountCents: number;
  recordedAt: Date;
}

export interface BudgetYear extends BudgetFigure {
  fiscalYear: number;
  /** Figures recorded for the year before the current one, newest first. */
  earlier: BudgetFigure[];
}

export async function getAssociationRecord(
  database: Database,
  associationId: string,
): Promise<AssociationRecord | null> {
  return database.inAssociation(associationId, async (tx) => {
    const row = await tx.selectFrom("association").selectAll().where("id", "=", associationId).executeTakeFirst();
    if (!row) return null;
    const {
      financialReportBylawsMonth: month,
      financialReportBylawsDay: day,
      homepagePhotoFileId: fileId,
      homepagePhotoAltText: altText,
      ...fields
    } = row;

    const budgetRows = await tx
      .selectFrom("associationBudget")
      .select(["fiscalYear", "amountCents", "recordedAt"])
      .where("associationId", "=", associationId)
      .orderBy("fiscalYear", "desc")
      .orderBy("recordedAt", "desc")
      .orderBy("sequence", "desc")
      .execute();
    const budgets: BudgetYear[] = [];
    for (const budget of budgetRows) {
      const figure = { amountCents: Number(budget.amountCents), recordedAt: budget.recordedAt };
      const year = budgets.at(-1);
      if (year?.fiscalYear === budget.fiscalYear) year.earlier.push(figure);
      else budgets.push({ fiscalYear: budget.fiscalYear, ...figure, earlier: [] });
    }

    const launch = await tx
      .selectFrom("siteStatusEvent")
      .select("previousWebsite")
      .where("associationId", "=", associationId)
      .where("change", "=", "launched")
      .orderBy("occurredAt", "desc")
      .orderBy("sequence", "desc")
      .limit(1)
      .executeTakeFirst();

    const roster = await tx
      .selectFrom("rosterParcel")
      .select((eb) => [
        eb.fn.countAll<string>().as("ever"),
        eb.fn.count<string>("id").filterWhere("removedAt", "is", null).as("current"),
      ])
      .where("associationId", "=", associationId)
      .executeTakeFirstOrThrow();

    return {
      ...fields,
      governingChapter: fields.governingChapter as GoverningChapter,
      financialReportBylawsDate: month !== null && day !== null ? { month, day } : null,
      homepagePhoto: fileId && altText ? { fileId, altText } : null,
      budgets,
      rosterParcelCount: Number(roster.ever) === 0 ? null : Number(roster.current),
      siteStatus: await siteStatus(tx, associationId),
      previousWebsite: launch?.previousWebsite ?? null,
    };
  });
}

/** The chapter governing an Association (D-258), or null for no such Association. */
export async function getGoverningChapter(database: Database, associationId: string): Promise<GoverningChapter | null> {
  return database.inAssociation(associationId, async (tx) => {
    const row = await tx.selectFrom("association").select("governingChapter").where("id", "=", associationId).executeTakeFirst();
    return row ? (row.governingChapter as GoverningChapter) : null;
  });
}

export interface AuditEntry {
  occurredAt: Date;
  actor: { kind: ActorKind; id: string; name: string };
  command: string;
  detail: Json;
}

/** The Association's audit log, oldest first. */
export async function listAuditEntries(database: Database, associationId: string): Promise<AuditEntry[]> {
  return database.inAssociation(associationId, async (tx) => {
    const rows = await tx
      .selectFrom("auditLog")
      .select(["occurredAt", "actorKind", "actorId", "actorName", "command", "detail"])
      .where("associationId", "=", associationId)
      .orderBy("occurredAt")
      .orderBy("id")
      .execute();
    return rows.map((row) => ({
      occurredAt: row.occurredAt,
      actor: { kind: row.actorKind as ActorKind, id: row.actorId, name: row.actorName },
      command: row.command,
      detail: row.detail,
    }));
  });
}

/**
 * Mercurius activity (D-114): every Staff Console action touching the
 * Association, newest first. The Staff Console's functions write these entries
 * in the same transaction as the change (D-121).
 */
export async function listMercuriusActivity(database: Database, associationId: string): Promise<AuditEntry[]> {
  return database.inAssociation(associationId, async (tx) => {
    const rows = await tx
      .selectFrom("auditLog")
      .select(["occurredAt", "actorKind", "actorId", "actorName", "command", "detail"])
      .where("associationId", "=", associationId)
      .where("actorKind", "=", "staff")
      .orderBy("occurredAt", "desc")
      .orderBy("id", "desc")
      .execute();
    return rows.map((row) => ({
      occurredAt: row.occurredAt,
      actor: { kind: row.actorKind as ActorKind, id: row.actorId, name: row.actorName },
      command: row.command,
      detail: row.detail,
    }));
  });
}

/** When an Association left Mercurius HOA, and in which time zone to say so; null if it hasn't (D-073). */
export async function getDeparture(
  database: Database,
  associationId: string,
): Promise<{ leftAt: Date; timeZone: string } | null> {
  return database.inAssociation(associationId, async (tx) => {
    const row = await tx
      .selectFrom("associationDeparture as d")
      .innerJoin("association as a", "a.id", "d.associationId")
      .select(["d.leftAt", "a.timeZone"])
      .where("d.associationId", "=", associationId)
      .executeTakeFirst();
    return row ? { leftAt: new Date(row.leftAt), timeZone: row.timeZone } : null;
  });
}
