import type { Database } from "@/server/db/database";
import type { ActorKind } from "@/server/commands/command";
import type { Json } from "@/server/db/schema.generated";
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
  declaredParcelCount: number | null;
  firmName: string | null;
  firmAddress: string | null;
  firmPhone: string | null;
  firmEmail: string | null;
  homepageDescription: string | null;
  membersMeetingNoticeDays: number;
  bylawsSetOwnNoticeRule: boolean;
  websiteNoticeRuleAdoptedOn: string | null;
  longerRetentionYears: number | null;
  /** The latest budget recorded for each fiscal year, newest year first. */
  budgets: { fiscalYear: number; amountCents: number }[];
  siteStatus: SiteStatus;
  /** The Previous website recorded at the latest launch: an address, "none", or null if not recorded. */
  previousWebsite: string | null;
}

export async function getAssociationRecord(
  database: Database,
  associationId: string,
): Promise<AssociationRecord | null> {
  return database.inAssociation(associationId, async (tx) => {
    const row = await tx.selectFrom("association").selectAll().where("id", "=", associationId).executeTakeFirst();
    if (!row) return null;

    const budgetRows = await tx
      .selectFrom("associationBudget")
      .select(["fiscalYear", "amountCents"])
      .distinctOn("fiscalYear")
      .where("associationId", "=", associationId)
      .orderBy("fiscalYear", "desc")
      .orderBy("recordedAt", "desc")
      .orderBy("sequence", "desc")
      .execute();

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
      ...row,
      budgets: budgetRows.map((b) => ({ fiscalYear: b.fiscalYear, amountCents: Number(b.amountCents) })),
      siteStatus: await siteStatus(tx, associationId),
      previousWebsite: launch?.previousWebsite ?? null,
    };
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
