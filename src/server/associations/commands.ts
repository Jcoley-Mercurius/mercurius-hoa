import { randomUUID } from "node:crypto";

import { sql } from "kysely";

import { subdomainProblem } from "@/lib/routing/address";
import { CommandRefused, defineCommand } from "@/server/commands/command";
import type { Tx } from "@/server/db/database";
import type { Json } from "@/server/db/schema.generated";
import { FileRefused } from "@/server/files/file-store";
import { MAX_PHOTO_BYTES, PHOTO_TYPES } from "@/server/files/file-types";
import { defaultTimeZone, floridaCounty, type FloridaCounty } from "./florida-counties";
import { monthName } from "./fiscal-year";
import { siteStatus } from "./site-status";

/**
 * Setting up and launching an Association (D-063, D-065, D-069, D-071, D-072).
 * These commands have no UI yet; the Staff Console and Workspace tickets add it.
 */

// ---------------------------------------------------------------------------
// Create (Mercurius Staff)
// ---------------------------------------------------------------------------

export interface CreateAssociationInput {
  legalName: string;
  county: string;
  subdomain: string;
  demo: boolean;
}

export const createAssociation = defineCommand<CreateAssociationInput, { associationId: string }>({
  name: "association.create",
  actors: ["staff"],
  associationId: () => randomUUID(),
  async execute({ tx, now, associationId }, input) {
    const legalName = requiredText(this.name, "The legal name", input.legalName);
    const county = floridaCounty(input.county);
    if (!county) throw new CommandRefused(this.name, `"${input.county}" is not a Florida county.`);

    const subdomain = input.subdomain.trim().toLowerCase();
    const problem = subdomainProblem(subdomain);
    if (problem === "malformed") {
      throw new CommandRefused(
        this.name,
        "A subdomain uses only lower-case letters, digits and inner hyphens, up to 63 characters.",
      );
    }
    if (problem === "reserved") throw new CommandRefused(this.name, `"${subdomain}" is reserved.`);
    if (await subdomainTaken(tx, subdomain)) {
      throw new CommandRefused(this.name, `The subdomain "${subdomain}" is already in use.`);
    }

    const timeZone = defaultTimeZone(county);
    await tx
      .insertInto("association")
      .values({ id: associationId, createdAt: now, legalName, county, timeZone, subdomain, demo: input.demo })
      .execute();

    return {
      output: { associationId },
      audit: { legalName, county, timeZone, subdomain, demo: input.demo },
    };
  },
});

async function subdomainTaken(tx: Tx, subdomain: string): Promise<boolean> {
  const { rows } = await sql<{ id: string | null }>`
    select public.association_id_for_subdomain(${subdomain}) as id
  `.execute(tx);
  return rows[0]?.id != null;
}

// ---------------------------------------------------------------------------
// Edit the record and homepage (Manager)
// ---------------------------------------------------------------------------

/** The D-069 record and the D-066 homepage fields a Manager keeps. */
export interface AssociationRecordChanges {
  legalName?: string;
  displayName?: string | null;
  /** Changing the county without giving a time zone sets the county's default one. */
  county?: string;
  timeZone?: string;
  fiscalYearStartMonth?: number;
  declaredParcelCount?: number | null;
  firmName?: string | null;
  firmAddress?: string | null;
  firmPhone?: string | null;
  firmEmail?: string | null;
  homepageDescription?: string | null;
  /** The bylaws' Members' Meeting notice period in days (L-12). */
  membersMeetingNoticeDays?: number;
  /** Whether the bylaws set their own Members' Meeting notice rule (L-15). */
  membersMeetingBylawsOwnRule?: boolean;
  /** Whether the bylaws set their own Board Meeting notice rule (D-079). Needs a summary while on. */
  boardMeetingBylawsOwnRule?: boolean;
  /** That rule in brief; it replaces the statutory lines on the notice checklist (D-079). */
  boardMeetingBylawsRuleSummary?: string | null;
  /** When the § 720.303(2)(c)1 website-notice rule was adopted, as YYYY-MM-DD, or null if not (L-5). */
  websiteNoticeRuleAdoptedOn?: string | null;
  /** The bylaws' annual financial-report date, or null for 90 days after the fiscal year (D-094). */
  financialReportBylawsDate?: { month: number; day: number } | null;
  /** The governing documents' longer retention period, over 7 years, or null (D-089). */
  longerRetentionYears?: number | null;
}

export const editAssociationRecord = defineCommand<
  { associationId: string; changes: AssociationRecordChanges },
  void
>({
  name: "association.edit_record",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, associationId }, { changes }) {
    const current = await tx
      .selectFrom("association")
      .selectAll()
      .where("id", "=", associationId)
      .executeTakeFirst();
    if (!current) throw new CommandRefused(this.name, "There is no such Association.");

    const next = normalise(this.name, changes);
    if (next.county !== undefined && changes.timeZone === undefined && next.county !== current.county) {
      next.timeZone = defaultTimeZone(next.county);
    }
    const boardRule = next.boardMeetingBylawsOwnRule ?? current.boardMeetingBylawsOwnRule;
    if (boardRule) {
      const summary = next.boardMeetingBylawsRuleSummary !== undefined
        ? next.boardMeetingBylawsRuleSummary
        : current.boardMeetingBylawsRuleSummary;
      if (!summary) {
        throw new CommandRefused(this.name, "Summarise the bylaws' Board Meeting notice rule.");
      }
    } else if (next.boardMeetingBylawsRuleSummary !== undefined || current.boardMeetingBylawsRuleSummary !== null) {
      // The summary means something only while the bylaws' own rule applies.
      next.boardMeetingBylawsRuleSummary = null;
    }

    // A live homepage keeps the fields launch required, or the Public Site would vanish (D-071).
    const missing = missingHomepageFields({ ...current, ...next });
    if (missing.length > 0 && (await siteStatus(tx, associationId)) === "live") {
      throw new CommandRefused(this.name, `The live homepage needs ${missing.join(", ")}.`);
    }

    const changed: Record<string, Json> = {};
    for (const [field, value] of Object.entries(next) as [keyof typeof next, Json][]) {
      const before = current[field] as Json;
      if (before !== value) changed[field] = { from: before, to: value };
    }
    if (Object.keys(changed).length === 0) {
      throw new CommandRefused(this.name, "Nothing would change.");
    }

    await tx.updateTable("association").set(next).where("id", "=", associationId).execute();
    return { output: undefined, audit: { changes: changed } };
  },
});

function normalise(command: string, changes: AssociationRecordChanges) {
  const out: Partial<{
    legalName: string;
    displayName: string | null;
    county: FloridaCounty;
    timeZone: string;
    fiscalYearStartMonth: number;
    declaredParcelCount: number | null;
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
    financialReportBylawsMonth: number | null;
    financialReportBylawsDay: number | null;
    longerRetentionYears: number | null;
  }> = {};

  if (changes.legalName !== undefined) out.legalName = requiredText(command, "The legal name", changes.legalName);
  if (changes.county !== undefined) {
    const county = floridaCounty(changes.county);
    if (!county) throw new CommandRefused(command, `"${changes.county}" is not a Florida county.`);
    out.county = county;
  }
  if (changes.timeZone !== undefined) {
    if (!isTimeZone(changes.timeZone)) {
      throw new CommandRefused(command, `"${changes.timeZone}" is not a time zone.`);
    }
    out.timeZone = changes.timeZone;
  }
  if (changes.fiscalYearStartMonth !== undefined) {
    out.fiscalYearStartMonth = wholeNumber(command, "The fiscal year's first month", changes.fiscalYearStartMonth, 1, 12);
  }
  if (changes.declaredParcelCount !== undefined) {
    out.declaredParcelCount =
      changes.declaredParcelCount === null
        ? null
        : wholeNumber(command, "The declared parcel count", changes.declaredParcelCount, 0);
  }
  for (const field of [
    "displayName",
    "firmName",
    "firmAddress",
    "firmPhone",
    "homepageDescription",
    "boardMeetingBylawsRuleSummary",
  ] as const) {
    if (changes[field] !== undefined) out[field] = optionalText(changes[field]);
  }
  if (changes.firmEmail !== undefined) {
    const email = optionalText(changes.firmEmail);
    if (email !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new CommandRefused(command, `"${email}" is not an e-mail address.`);
    }
    out.firmEmail = email;
  }
  if (changes.membersMeetingNoticeDays !== undefined) {
    out.membersMeetingNoticeDays = wholeNumber(
      command,
      "The Members' Meeting notice period",
      changes.membersMeetingNoticeDays,
      1,
    );
  }
  if (changes.membersMeetingBylawsOwnRule !== undefined) {
    out.membersMeetingBylawsOwnRule = changes.membersMeetingBylawsOwnRule;
  }
  if (changes.boardMeetingBylawsOwnRule !== undefined) out.boardMeetingBylawsOwnRule = changes.boardMeetingBylawsOwnRule;
  if (changes.websiteNoticeRuleAdoptedOn !== undefined) {
    if (changes.websiteNoticeRuleAdoptedOn?.trim() === "") {
      throw new CommandRefused(command, "Enter the date the (2)(c)1 rule was adopted.");
    }
    if (changes.websiteNoticeRuleAdoptedOn !== null && !isCalendarDate(changes.websiteNoticeRuleAdoptedOn)) {
      throw new CommandRefused(command, "The (2)(c)1 adoption date must be a date such as 2026-03-14.");
    }
    out.websiteNoticeRuleAdoptedOn = changes.websiteNoticeRuleAdoptedOn;
  }
  if (changes.financialReportBylawsDate !== undefined) {
    const date = changes.financialReportBylawsDate;
    if (date === null) {
      out.financialReportBylawsMonth = null;
      out.financialReportBylawsDay = null;
    } else {
      out.financialReportBylawsMonth = wholeNumber(command, "The financial report's month", date.month, 1, 12);
      out.financialReportBylawsDay = wholeNumber(
        command,
        `The financial report's day in ${monthName(date.month)}`,
        date.day,
        1,
        DAYS_IN_MONTH[date.month - 1],
      );
    }
  }
  if (changes.longerRetentionYears !== undefined) {
    out.longerRetentionYears =
      changes.longerRetentionYears === null
        ? null
        : wholeNumber(command, "A longer retention period", changes.longerRetentionYears, 8);
  }
  return out;
}

// ---------------------------------------------------------------------------
// The homepage photo (Manager)
// ---------------------------------------------------------------------------

/**
 * Sets the homepage photo (D-066) from an upload, or changes the current photo's
 * description. The description is what a screen reader says in its place, so a
 * photo always has one (D-158). The old photo's file is kept.
 */
export const setHomepagePhoto = defineCommand<
  { associationId: string; uploadId?: string; altText: string },
  { fileId: string }
>({
  name: "association.set_homepage_photo",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, associationId, keepUpload }, input) {
    const altText = requiredText(this.name, "The photo's description", input.altText);
    const current = await tx
      .selectFrom("association")
      .select(["homepagePhotoFileId", "homepagePhotoAltText"])
      .where("id", "=", associationId)
      .executeTakeFirst();
    if (!current) throw new CommandRefused(this.name, "There is no such Association.");
    if (!input.uploadId && !current.homepagePhotoFileId) {
      throw new CommandRefused(this.name, "Choose a photo to upload.");
    }

    let photo: Json | undefined;
    let fileId = current.homepagePhotoFileId!;
    if (input.uploadId) {
      try {
        const file = await keepUpload({ uploadId: input.uploadId, types: PHOTO_TYPES, maxBytes: MAX_PHOTO_BYTES });
        fileId = file.id;
        photo = {
          from: current.homepagePhotoFileId,
          to: file.id,
          contentType: file.contentType,
          sizeBytes: file.sizeBytes,
          sha256: file.sha256,
        };
      } catch (error) {
        if (error instanceof FileRefused) throw new CommandRefused(this.name, error.message);
        throw error;
      }
    } else if (altText === current.homepagePhotoAltText) {
      throw new CommandRefused(this.name, "Nothing would change.");
    }

    await tx
      .updateTable("association")
      .set({ homepagePhotoFileId: fileId, homepagePhotoAltText: altText })
      .where("id", "=", associationId)
      .execute();
    return {
      output: { fileId },
      audit: {
        photo,
        altText: altText === current.homepagePhotoAltText ? undefined : { from: current.homepagePhotoAltText, to: altText },
      },
    };
  },
});

/** Takes the photo off the homepage. Its file is kept. */
export const removeHomepagePhoto = defineCommand<{ associationId: string }, void>({
  name: "association.remove_homepage_photo",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, associationId }) {
    const current = await tx
      .selectFrom("association")
      .select(["homepagePhotoFileId", "homepagePhotoAltText"])
      .where("id", "=", associationId)
      .executeTakeFirst();
    if (!current?.homepagePhotoFileId) throw new CommandRefused(this.name, "The homepage has no photo.");
    await tx
      .updateTable("association")
      .set({ homepagePhotoFileId: null, homepagePhotoAltText: null })
      .where("id", "=", associationId)
      .execute();
    return {
      output: undefined,
      audit: { fileId: current.homepagePhotoFileId, altText: current.homepagePhotoAltText },
    };
  },
});

// ---------------------------------------------------------------------------
// Budget per fiscal year, with history (Manager)
// ---------------------------------------------------------------------------

export const recordBudget = defineCommand<
  { associationId: string; fiscalYear: number; amountCents: number },
  void
>({
  name: "association.record_budget",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, associationId }, input) {
    const fiscalYear = wholeNumber(this.name, "The fiscal year", input.fiscalYear, 1900, 2999);
    const amountCents = wholeNumber(this.name, "The budget", input.amountCents, 0);
    const previous = await tx
      .selectFrom("associationBudget")
      .select("amountCents")
      .where("associationId", "=", associationId)
      .where("fiscalYear", "=", fiscalYear)
      .orderBy("recordedAt", "desc")
      .orderBy("sequence", "desc")
      .limit(1)
      .executeTakeFirst();
    await tx
      .insertInto("associationBudget")
      .values({ associationId, fiscalYear, amountCents, recordedAt: now })
      .execute();
    return {
      output: undefined,
      audit: {
        fiscalYear,
        amountCents,
        previousAmountCents: previous ? Number(previous.amountCents) : null,
      },
    };
  },
});

// ---------------------------------------------------------------------------
// Launch and take offline (Manager)
// ---------------------------------------------------------------------------

/** The Previous website recorded at launch (D-147). */
export type PreviousWebsite = { kind: "none" } | { kind: "address"; address: string };

export const launchSite = defineCommand<
  { associationId: string; authorisingDirector: string; previousWebsite?: PreviousWebsite },
  void
>({
  name: "association.launch",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, associationId }, input) {
    const director = requiredText(this.name, "The authorising director", input.authorisingDirector);
    if ((await siteStatus(tx, associationId)) === "live") {
      throw new CommandRefused(this.name, "The site is already live.");
    }

    const homepage = await tx
      .selectFrom("association")
      .select(["displayName", "firmName", "firmPhone", "firmEmail"])
      .where("id", "=", associationId)
      .executeTakeFirst();
    if (!homepage) throw new CommandRefused(this.name, "There is no such Association.");
    const missing = missingHomepageFields(homepage);
    if (missing.length > 0) {
      throw new CommandRefused(this.name, `Fill in the homepage first: ${missing.join(", ")}.`);
    }

    const previousWebsite = previousWebsiteValue(this.name, input.previousWebsite);
    await tx
      .insertInto("siteStatusEvent")
      .values({ associationId, change: "launched", occurredAt: now, authorisingDirector: director, previousWebsite })
      .execute();
    return { output: undefined, audit: { authorisingDirector: director, previousWebsite } };
  },
});

export const takeSiteOffline = defineCommand<
  { associationId: string; authorisingDirector: string; reason: string },
  void
>({
  name: "association.take_offline",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, associationId }, input) {
    const director = requiredText(this.name, "The authorising director", input.authorisingDirector);
    const reason = requiredText(this.name, "The reason", input.reason);
    if ((await siteStatus(tx, associationId)) !== "live") {
      throw new CommandRefused(this.name, "The site is not live.");
    }
    await tx
      .insertInto("siteStatusEvent")
      .values({ associationId, change: "taken_offline", occurredAt: now, authorisingDirector: director, reason })
      .execute();
    return { output: undefined, audit: { authorisingDirector: director, reason } };
  },
});

/** The homepage fields a launch requires (D-071) that are empty. */
function missingHomepageFields(homepage: {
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

function previousWebsiteValue(command: string, previous: PreviousWebsite | undefined): string | null {
  if (!previous) return null;
  if (previous.kind === "none") return "none";
  return requiredText(command, "The previous website's address", previous.address);
}

// ---------------------------------------------------------------------------
// Field rules
// ---------------------------------------------------------------------------

function requiredText(command: string, label: string, value: string): string {
  const text = value.trim();
  if (!text) throw new CommandRefused(command, `${label} is required.`);
  return text;
}

function optionalText(value: string | null | undefined): string | null {
  const text = value?.trim();
  return text ? text : null;
}

function wholeNumber(command: string, label: string, value: number, min: number, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isInteger(value) || value < min || value > max) {
    const range = max === Number.MAX_SAFE_INTEGER ? `at least ${min}` : `from ${min} to ${max}`;
    throw new CommandRefused(command, `${label} must be a whole number ${range}.`);
  }
  return value;
}

// February has 28: a date that comes round every year.
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}
