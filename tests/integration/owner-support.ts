import { randomUUID } from "node:crypto";

import { expect } from "vitest";

import { editAssociationRecord, launchSite } from "@/server/associations/commands";
import { FakeClock } from "@/server/clock/clock";
import type { Database } from "@/server/db/database";
import { inviteOwner, viewOwnerInvitation } from "@/server/owner-area/invitations";
import { acceptAsNewOwnerLogin, signInToOwnerArea } from "@/server/owner-area/sign-in";
import { withCookies } from "@/server/people/accept";
import type { Request } from "@/server/people/sign-in";
import { applyRosterUpload } from "@/server/roster/commands";
import { getRoster } from "@/server/roster/queries";
import { ROSTER_TEMPLATE } from "@/server/roster/roster-csv";
import { createTestAssociation, invitedManager, PASSWORD, testServices, uniqueEmail } from "./support";

/** The Owner Area's test Association: its Roster, Manager, and owners signing in on its address. */

/** A browser: one place on the network, holding the cookies it has been given. */
export function browser(): Request {
  return { headers: new Headers(), source: `203.0.113.${Math.floor(Math.random() * 250)}-${randomUUID()}` };
}

export function keep(request: Request, outcome: object): Request {
  return "cookies" in outcome && outcome.cookies instanceof Headers ? withCookies(request, outcome.cookies) : request;
}

export const ADA_NOTICE_EMAIL = "ada.notice@test.invalid";
export const ADA_TELEPHONE = "(239) 555-0111";
export const P1 = "99-45-24-01-00001.0010";
export const P2 = "99-45-24-01-00001.0020";
export const P3 = "99-45-24-01-00001.0030";
export const P4 = "99-45-24-01-00001.0040";

/** Ada owns two Parcels; Sandpiper is an LLC with a representative; Grace and Lin own one each. */
export function rosterCsv(): string {
  const quote = (cell: string) => (/[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell);
  const rows = [
    [P1, "1 Egret Run", "Ada Lovelace", "1 Egret Run", "", "", ADA_NOTICE_EMAIL, "2026-01-22", "Signed consent form", ADA_TELEPHONE],
    [P2, "5 Egret Run", "Ada Lovelace", "1 Egret Run"],
    [P3, "9 Egret Run", "Sandpiper Holdings LLC", "PO Box 9, Fort Myers", "Daniel Price", "Managing member"],
    [P4, "13 Egret Run", "Grace Hopper", "13 Egret Run"],
    ["99-45-24-01-00001.0050", "17 Egret Run", "Lin Existing", "17 Egret Run"],
  ];
  const lines = rows.map((cells) => [...cells, ...Array(10 - cells.length).fill("")].map(quote).join(","));
  return [ROSTER_TEMPLATE.trim(), ...lines].join("\r\n");
}

/** A launched Association with the Roster above, its Manager, and Owner Area services. */
export async function launchedAssociation(database: Database, { launch = true, demo = false } = {}) {
  const clock = new FakeClock(new Date());
  const services = testServices({ database, clock, surface: "site" });
  const { associationId, subdomain } = await createTestAssociation(services.run, { demo });
  const manager = await invitedManager(services, associationId);
  await services.run(editAssociationRecord, manager, {
    associationId,
    changes: { displayName: "Test Lakes", firmName: "Lakeside Management", firmPhone: "(239) 555-0199" },
  });
  await services.run(applyRosterUpload, manager, { associationId, csv: rosterCsv() });
  if (launch) await services.run(launchSite, manager, { associationId, authorisingDirector: "A Director" });

  const roster = await getRoster(database, associationId);
  const ownerId = (name: string) => roster.owners.find((o) => o.name === name)!.id;
  const parcelId = (id: string) => roster.parcels.find((p) => p.parcelId === id)!.id;
  return { clock, services, associationId, subdomain, manager, ownerId, parcelId };
}

export type Setup = Awaited<ReturnType<typeof launchedAssociation>>;

/** Invites a person on the Roster, accepts with a new login and signs in on the Association's address. */
export async function signedInOwner(database: Database, setup: Setup, person: { ownerId: string } | { representativeId: string }) {
  const { services, associationId, manager } = setup;
  const email = uniqueEmail("owner");
  // The command's token, not the e-mail's link: a demo keeps owners' e-mail unsent (D-151).
  const { token } = await services.run(inviteOwner, manager, { associationId, person, email });
  const view = (await viewOwnerInvitation(database, associationId, token, services.clock.now()))!;
  expect(await acceptAsNewOwnerLogin(services, browser(), associationId, { token, statement: view.statement, password: PASSWORD })).toEqual({
    kind: "accepted",
    email,
  });
  const request = browser();
  const signedIn = await signInToOwnerArea(services, request, associationId, { email, password: PASSWORD });
  expect(signedIn.kind).toBe("signed-in");
  return { email, token, view, request: keep(request, signedIn) };
}
