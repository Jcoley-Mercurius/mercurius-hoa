import { TZDate } from "@date-fns/tz";

import {
  createAssociation,
  editAssociationRecord,
  launchSite,
  recordBudget,
} from "@/server/associations/commands";
import { randomUUID } from "node:crypto";

import { addDays } from "@/server/clock/calendar";
import type { FakeClock } from "@/server/clock/clock";
import { createCommandRunner, type Actor } from "@/server/commands/command";
import type { Database } from "@/server/db/database";
import { MemoryTransport } from "@/server/mail/transport";
import { acceptManagerInvitation, addFictionalManager, inviteManager } from "@/server/people/invitations";

/**
 * The Heron Reach demo seed (D-148, D-153). It runs the app's own commands as
 * named actors with the clock fake set to each moment in the story, so every
 * record and audit entry is real. Every date is relative to the reset moment R
 * in US Eastern time; the fiscal year is the calendar year.
 *
 * Later tickets extend it with the Roster, documents, Contracts, the landscape
 * Bid Request and the Notices (D-153 to D-155).
 */

export const HERON_REACH_TIME_ZONE = "America/New_York";
export const HERON_REACH_SUBDOMAIN = "heronreach-demo";

/** The fictional Manager (D-150). She holds the Manager role but can never sign in. */
export const DANA_WHITFIELD: Actor = {
  kind: "manager",
  id: "6d0a3c55-1f7e-4c1e-9a52-0d1a1d5e0001",
  name: "Dana Whitfield",
};
export const DANA_WHITFIELD_EMAIL = "dana.whitfield@bayline.example.com";

/**
 * A real person's Manager login on the demo, for presenting it (D-150). They
 * enrol an authenticator at their first sign-in, like any Manager.
 */
export interface Presenter {
  name: string;
  email: string;
  password: string;
  camLicenceNumber?: string;
}

/** The fictional Mercurius Staff member (D-152). An actor only; can never sign in. */
export const MORGAN_REYES: Actor = {
  kind: "staff",
  id: "6d0a3c55-1f7e-4c1e-9a52-0d1a1d5e0002",
  name: "Morgan Reyes",
};

/** The President, the usual typed authorising director (D-153). */
export const MARJORIE_KEANE = "Marjorie Keane";

export const HERON_REACH = {
  legalName: "Heron Reach Homeowners' Association, Inc.",
  displayName: "Heron Reach",
  county: "Lee",
  declaredParcelCount: 120,
  budgetCents: 412_000_00,
  previousYearBudgetCents: 398_500_00,
  firm: {
    firmName: "Bayline Community Management",
    firmAddress: "4100 Bayline Commons Drive, Suite 210\nFort Myers, FL 33912",
    firmPhone: "(239) 555-0142",
    firmEmail: "office@bayline.example.com",
  },
  homepageDescription:
    "Heron Reach is a community of 120 homes around two lakes in Lee County. " +
    "This website carries the Association's meeting notices and, for parcel owners, its official documents.",
} as const;

/** The story's milestones, in days from R. */
export const HERON_REACH_TIMELINE = {
  created: -120,
  recordKept: -119,
  launched: -90,
} as const;

/** R shifted by whole days in US Eastern time, keeping its wall-clock time. */
export function relativeToR(resetMoment: Date, days: number): Date {
  return addDays(resetMoment, days, HERON_REACH_TIME_ZONE);
}

export async function seedHeronReach({
  database,
  clock,
  resetMoment,
  subdomain = HERON_REACH_SUBDOMAIN,
  presenter,
}: {
  database: Database;
  clock: FakeClock;
  resetMoment: Date;
  /** Further demo Associations each take their own subdomain (D-150). */
  subdomain?: string;
  presenter?: Presenter;
}): Promise<{ associationId: string; presenterId: string | null }> {
  // The seed e-mails nobody: every message it sends stays in memory, and its
  // copy is kept like any other (D-151).
  const mailer = new MemoryTransport();
  const run = createCommandRunner({ database, clock, mailer });
  const at = (days: number) => clock.set(relativeToR(resetMoment, days));
  const year = new TZDate(resetMoment, HERON_REACH_TIME_ZONE).getFullYear();

  at(HERON_REACH_TIMELINE.created);
  const { associationId } = await run(createAssociation, MORGAN_REYES, {
    legalName: HERON_REACH.legalName,
    county: HERON_REACH.county,
    subdomain,
    demo: true,
  });

  await run(addFictionalManager, MORGAN_REYES, {
    associationId,
    personId: DANA_WHITFIELD.id,
    name: DANA_WHITFIELD.name,
    email: DANA_WHITFIELD_EMAIL,
  });

  at(HERON_REACH_TIMELINE.recordKept);
  await run(editAssociationRecord, DANA_WHITFIELD, {
    associationId,
    changes: {
      displayName: HERON_REACH.displayName,
      timeZone: HERON_REACH_TIME_ZONE,
      fiscalYearStartMonth: 1,
      declaredParcelCount: HERON_REACH.declaredParcelCount,
      ...HERON_REACH.firm,
      homepageDescription: HERON_REACH.homepageDescription,
      membersMeetingNoticeDays: 14,
      bylawsSetOwnNoticeRule: false,
      websiteNoticeRuleAdoptedOn: null,
      longerRetentionYears: null,
    },
  });
  await run(recordBudget, DANA_WHITFIELD, {
    associationId,
    fiscalYear: year - 1,
    amountCents: HERON_REACH.previousYearBudgetCents,
  });
  await run(recordBudget, DANA_WHITFIELD, {
    associationId,
    fiscalYear: year,
    amountCents: HERON_REACH.budgetCents,
  });

  at(HERON_REACH_TIMELINE.launched);
  await run(launchSite, DANA_WHITFIELD, {
    associationId,
    authorisingDirector: MARJORIE_KEANE,
    previousWebsite: { kind: "none" },
  });

  let presenterId: string | null = null;
  if (presenter) {
    clock.set(resetMoment);
    presenterId = await addPresenter(run, mailer, associationId, presenter);
  }

  return { associationId, presenterId };
}

/** Invites the presenter as Morgan Reyes would and accepts on their behalf with their chosen password. */
async function addPresenter(
  run: ReturnType<typeof createCommandRunner>,
  mailer: MemoryTransport,
  associationId: string,
  presenter: Presenter,
): Promise<string> {
  await run(inviteManager, MORGAN_REYES, { associationId, email: presenter.email });
  const link = mailer.linksTo(presenter.email).find((url) => url.includes("/invitation/"));
  if (!link) throw new Error(`No invitation reached ${presenter.email}.`);
  const personId = randomUUID();
  await run(acceptManagerInvitation, { kind: "person", id: personId, name: presenter.name }, {
    associationId,
    token: link.slice(link.lastIndexOf("/") + 1),
    newLogin: {
      name: presenter.name,
      camLicenceNumber: presenter.camLicenceNumber ?? "Not applicable (presenter)",
      password: presenter.password,
    },
  });
  return personId;
}
