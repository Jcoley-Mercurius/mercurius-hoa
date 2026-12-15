import { randomUUID } from "node:crypto";

import { sql } from "kysely";

import { subdomainProblem } from "@/lib/routing/address";
import type { DnsRecord } from "@/server/domains/hosting";
import { defaultTimeZone, floridaCounty } from "@/server/associations/florida-counties";
import { isGoverningChapter, type GoverningChapter } from "@/server/associations/governing-chapter";
import type { SiteStatus } from "@/server/associations/site-status";
import { ARCHIVED_DEMO, CommandRefused, READ_ONLY } from "@/server/commands/command";
import type { Tx } from "@/server/db/database";
import { deliverRecorded, keptCopy, withheldAsDemonstration, type PendingEmail } from "@/server/mail/outbox";
import { isMercuriusAddress, isSharedMailbox, normaliseEmail, SHARED_MAILBOX_REFUSAL } from "@/server/people/addresses";
import {
  invitationExpiry,
  managerInvitationStatus,
  type ManagerInvitationStatus,
} from "@/server/people/invitation-status";
import {
  managerInvitationEmail,
  newInvitationToken,
  refuseMercuriusAddressOnLiveAssociation,
} from "@/server/people/invitations";
import { isPostgresError, type StaffConsoleDatabase } from "./database";
import type { SignedInStaff, StaffServices } from "./services";

/**
 * Setting up Associations from the Staff Console (D-063, D-064). Staff see only
 * an Association's setup facts: its names, county, governing chapter, Managers,
 * address, demo flag and live status, read through the staff_console views. Every change goes
 * through a staff_console function that writes its Mercurius activity entry in
 * the same transaction (D-114, D-121).
 */

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export interface AssociationSetup {
  id: string;
  createdAt: Date;
  legalName: string;
  displayName: string | null;
  county: string;
  /** Chosen by staff at setup (D-258). */
  governingChapter: GoverningChapter;
  subdomain: string;
  demo: boolean;
  siteStatus: SiteStatus;
  /** Its own domain, if one is connected (D-065). */
  ownDomain: SetupOwnDomain | null;
  /** When and on whose instruction it left Mercurius HOA, if it has (D-073). */
  departure: SetupDeparture | null;
  /** The Management Firm on file: the contact staff phone before resetting a Manager's second factor (D-126). */
  firm: { name: string | null; phone: string | null };
  /** When a demo was archived by a reset, if it was (D-157). */
  archive: SetupArchive | null;
  /** The archived demo this one replaced, if a reset made it. */
  replaces: string | null;
}

export interface SetupArchive {
  archivedAt: Date;
  /** The subdomain it had, which now serves the demo that replaced it, if one did. */
  fromSubdomain: string;
  /** The fresh demo that replaced it; null for a reset's seed that never finished. */
  replacedBy: string | null;
  /** Who reset it: a staff member, or a Manager of the demo. */
  by: { kind: "staff" | "manager"; name: string };
}

export interface SetupOwnDomain {
  domain: string;
  /** Hosting found it configured, so the subdomain redirects to it. */
  configured: boolean;
  /** When a check found it broken after it was configured, if one did since (D-239). */
  stoppedWorkingAt: Date | null;
  /** The DNS records hosting asked for when it was connected. */
  dnsRecords: DnsRecord[];
  connectedAt: Date;
  /** Its www. or bare form, if it has one (D-240). */
  otherForm: SetupOtherForm | null;
}

/**
 * An own domain's other form: added to hosting as a redirect to the own domain,
 * with the DNS records hosting asked for, or not added, with the reason.
 */
export type SetupOtherForm =
  | { domain: string; added: true; dnsRecords: DnsRecord[] }
  | { domain: string; added: false; refusal: string };

export interface SetupDeparture {
  leftAt: Date;
  authorisingDirector: string;
  writtenInstruction: string;
}

export interface FormerSubdomain {
  subdomain: string;
  retiredAt: Date;
}

export interface SetupManager {
  personId: string;
  name: string;
  email: string;
  grantedAt: Date;
  /** Whether they have an authenticator app that staff could reset (D-126). */
  twoFactorEnabled: boolean;
  /** False for a demo's fictional Manager, such as Dana Whitfield (D-150). */
  canSignIn: boolean;
}

export interface SetupInvitation {
  id: string;
  email: string;
  invitedAt: Date;
  expiresAt: Date;
  status: ManagerInvitationStatus;
}

/** A change of Management Firm recorded on a director's written instruction (D-067). */
export interface SetupFirmChange {
  id: string;
  changedAt: Date;
  authorisingDirector: string;
  instructionFileName: string | null;
  outgoingFirmName: string | null;
  incomingFirmName: string;
  incomingManagerEmail: string;
}

export interface AssociationSetupSummary extends AssociationSetup {
  managers: SetupManager[];
}

export interface AssociationSetupDetail extends AssociationSetupSummary {
  invitations: SetupInvitation[];
  /** Subdomains it has given up, newest first; each redirects to its current address. */
  formerSubdomains: FormerSubdomain[];
  /** Changes of Management Firm, newest first. */
  firmChanges: SetupFirmChange[];
}

/** The name an Association goes by. */
export function setupName(association: Pick<AssociationSetup, "legalName" | "displayName">): string {
  return association.displayName ?? association.legalName;
}

function setupQuery(tx: Tx) {
  return tx
    .selectFrom("staffConsole.associationSetup")
    .select([
      "id",
      "createdAt",
      "legalName",
      "displayName",
      "county",
      "governingChapter",
      "subdomain",
      "demo",
      "siteStatus",
      "ownDomain",
      "ownDomainConfigured",
      "ownDomainDnsRecords",
      "ownDomainConnectedAt",
      "ownDomainUnconfiguredAt",
      "ownDomainOtherForm",
      "ownDomainOtherFormDnsRecords",
      "ownDomainOtherFormRefusal",
      "leftAt",
      "leftAuthorisingDirector",
      "leftWrittenInstruction",
      "firmName",
      "firmPhone",
      "archivedAt",
      "archivedFromSubdomain",
      "replacedBy",
      "archivedByKind",
      "archivedByName",
      "replaces",
    ]);
}

type SetupRow = Awaited<ReturnType<ReturnType<typeof setupQuery>["execute"]>>[number];

function toSetup(row: SetupRow): AssociationSetup {
  return {
    id: row.id!,
    createdAt: new Date(row.createdAt!),
    legalName: row.legalName!,
    displayName: row.displayName,
    county: row.county!,
    governingChapter: row.governingChapter as GoverningChapter,
    subdomain: row.subdomain!,
    demo: row.demo!,
    siteStatus: row.siteStatus as SiteStatus,
    ownDomain: row.ownDomain
      ? {
          domain: row.ownDomain,
          configured: row.ownDomainConfigured!,
          stoppedWorkingAt: row.ownDomainUnconfiguredAt ? new Date(row.ownDomainUnconfiguredAt) : null,
          dnsRecords: row.ownDomainDnsRecords as unknown as DnsRecord[],
          connectedAt: new Date(row.ownDomainConnectedAt!),
          otherForm: !row.ownDomainOtherForm
            ? null
            : row.ownDomainOtherFormRefusal
              ? { domain: row.ownDomainOtherForm, added: false, refusal: row.ownDomainOtherFormRefusal }
              : {
                  domain: row.ownDomainOtherForm,
                  added: true,
                  dnsRecords: row.ownDomainOtherFormDnsRecords as unknown as DnsRecord[],
                },
        }
      : null,
    departure: row.leftAt
      ? {
          leftAt: new Date(row.leftAt),
          authorisingDirector: row.leftAuthorisingDirector!,
          writtenInstruction: row.leftWrittenInstruction!,
        }
      : null,
    firm: { name: row.firmName, phone: row.firmPhone },
    archive: row.archivedAt
      ? {
          archivedAt: new Date(row.archivedAt),
          fromSubdomain: row.archivedFromSubdomain!,
          replacedBy: row.replacedBy,
          by: { kind: row.archivedByKind as "staff" | "manager", name: row.archivedByName! },
        }
      : null,
    replaces: row.replaces,
  };
}

async function managersOf(tx: Tx, associationIds: string[]): Promise<Map<string, SetupManager[]>> {
  const byAssociation = new Map<string, SetupManager[]>();
  if (associationIds.length === 0) return byAssociation;
  const rows = await tx
    .selectFrom("staffConsole.associationManager")
    .select(["associationId", "personId", "name", "email", "grantedAt", "twoFactorEnabled", "canSignIn"])
    .where("associationId", "in", associationIds)
    .orderBy("grantedAt")
    .orderBy("name")
    .execute();
  for (const row of rows) {
    const managers = byAssociation.get(row.associationId!) ?? [];
    managers.push({
      personId: row.personId!,
      name: row.name!,
      email: row.email!,
      grantedAt: new Date(row.grantedAt!),
      twoFactorEnabled: row.twoFactorEnabled!,
      canSignIn: row.canSignIn!,
    });
    byAssociation.set(row.associationId!, managers);
  }
  return byAssociation;
}

/** Every Association, by name, with its Managers; archived demos among them (D-157). */
export async function listAssociationSetups(database: StaffConsoleDatabase): Promise<AssociationSetupSummary[]> {
  return database.transaction(async (tx) => {
    const associations = (await setupQuery(tx).execute()).map(toSetup);
    const managers = await managersOf(
      tx,
      associations.map((a) => a.id),
    );
    return associations
      .map((association) => ({ ...association, managers: managers.get(association.id) ?? [] }))
      .sort((a, b) => setupName(a).localeCompare(setupName(b)) || a.id.localeCompare(b.id));
  });
}

/** One Association's setup facts, Managers and Manager invitations; null if there is none. */
export async function getAssociationSetup(
  database: StaffConsoleDatabase,
  associationId: string,
  now: Date,
): Promise<AssociationSetupDetail | null> {
  return database.transaction(async (tx) => {
    const row = await setupQuery(tx).where("id", "=", associationId).executeTakeFirst();
    if (!row) return null;
    const managers = (await managersOf(tx, [associationId])).get(associationId) ?? [];
    const invitations = await tx
      .selectFrom("staffConsole.managerInvitation")
      .select(["id", "email", "invitedAt", "expiresAt", "accepted", "replaced", "withdrawn"])
      .where("associationId", "=", associationId)
      .orderBy("invitedAt", "desc")
      .execute();
    const former = await tx
      .selectFrom("staffConsole.formerSubdomain")
      .select(["subdomain", "retiredAt"])
      .where("associationId", "=", associationId)
      .orderBy("retiredAt", "desc")
      .orderBy("subdomain")
      .execute();
    const firmChanges = await tx
      .selectFrom("staffConsole.managementFirmChange")
      .select([
        "id",
        "changedAt",
        "authorisingDirector",
        "instructionFileName",
        "outgoingFirmName",
        "incomingFirmName",
        "incomingManagerEmail",
      ])
      .where("associationId", "=", associationId)
      .orderBy("changedAt", "desc")
      .execute();
    return {
      ...toSetup(row),
      managers,
      formerSubdomains: former.map((f) => ({ subdomain: f.subdomain!, retiredAt: new Date(f.retiredAt!) })),
      firmChanges: firmChanges.map((change) => ({
        id: change.id!,
        changedAt: new Date(change.changedAt!),
        authorisingDirector: change.authorisingDirector!,
        instructionFileName: change.instructionFileName,
        outgoingFirmName: change.outgoingFirmName,
        incomingFirmName: change.incomingFirmName!,
        incomingManagerEmail: change.incomingManagerEmail!,
      })),
      invitations: invitations.map((invitation) => {
        const expiresAt = new Date(invitation.expiresAt!);
        return {
          id: invitation.id!,
          email: invitation.email!,
          invitedAt: new Date(invitation.invitedAt!),
          expiresAt,
          status: managerInvitationStatus(
            { expiresAt, accepted: invitation.accepted!, replaced: invitation.replaced!, withdrawn: invitation.withdrawn! },
            now,
          ),
        };
      }),
    };
  });
}

// ---------------------------------------------------------------------------
// Create an Association and invite its first Manager
// ---------------------------------------------------------------------------

export interface NewAssociation {
  legalName: string;
  county: string;
  /** "720" or "718"; staff must choose (D-258). */
  governingChapter: string;
  subdomain: string;
  /** The first Manager's e-mail address (D-064). */
  managerEmail: string;
}

const CREATE = "association.create";

/** What is wrong with a new Association's details, field by field; empty when nothing is. */
export type NewAssociationProblems = Partial<Record<keyof NewAssociation, string>>;

export function checkNewAssociation(input: NewAssociation): NewAssociationProblems {
  const problems: NewAssociationProblems = {};
  if (!input.legalName.trim()) problems.legalName = "Enter the Association's legal name.";
  if (!floridaCounty(input.county)) problems.county = "Choose the Florida county the community is in.";
  if (!isGoverningChapter(input.governingChapter)) {
    problems.governingChapter = "Choose whether Chapter 720 or Chapter 718 governs the Association.";
  }

  const subdomain = input.subdomain.trim().toLowerCase();
  const problem = subdomainProblem(subdomain);
  if (!subdomain) problems.subdomain = "Enter the Association's Mercurius subdomain.";
  else if (problem === "malformed") {
    problems.subdomain = "Use only lower-case letters, digits and inner hyphens, up to 63 characters.";
  } else if (problem === "reserved") problems.subdomain = `"${subdomain}" is reserved.`;

  const email = normaliseEmail(input.managerEmail);
  if (!email) problems.managerEmail = "Enter the first Manager's e-mail address.";
  else if (isSharedMailbox(email)) problems.managerEmail = SHARED_MAILBOX_REFUSAL;
  // A new Association is never a demo, and a Mercurius address can manage only a demo (D-150, ADR-0001).
  else if (isMercuriusAddress(email)) {
    problems.managerEmail = "A Mercurius e-mail address can be a Manager only of a demo Association (ADR-0001).";
  }
  return problems;
}

/**
 * Creates an Association from its legal name, county, governing chapter and
 * subdomain, and invites its first Manager through the same invitation, link and
 * e-mail as every other Manager invitation (D-063, D-064, D-068). Both are written in one transaction,
 * each with its Mercurius activity entry; the e-mail goes after it commits.
 */
export async function createAssociationWithManager(
  services: StaffServices,
  staff: SignedInStaff,
  input: NewAssociation,
): Promise<{ associationId: string; invitationId: string }> {
  const problems = Object.values(checkNewAssociation(input));
  if (problems.length > 0) throw new CommandRefused(CREATE, problems.join(" "));

  const legalName = input.legalName.trim();
  const county = floridaCounty(input.county)!;
  const governingChapter = input.governingChapter as GoverningChapter;
  const subdomain = input.subdomain.trim().toLowerCase();
  const email = normaliseEmail(input.managerEmail)!;
  const associationId = randomUUID();
  const now = services.clock.now();

  try {
    const { invitationId, pending } = await services.database.transaction(async (tx) => {
      if (await subdomainHeld(tx, subdomain)) {
        throw new CommandRefused(CREATE, `The subdomain "${subdomain}" is already in use.`);
      }

      await sql`
        select staff_console.create_association(
          ${staff.id}::uuid, ${now}, ${associationId}::uuid, ${legalName}, ${county},
          ${defaultTimeZone(county)}, ${subdomain}, false, ${governingChapter}
        )
      `.execute(tx);
      return inviteManagerFromConsole(tx, { staffId: staff.id, now, associationId, email });
    });
    await deliverFromConsole(services, pending);
    return { associationId, invitationId };
  } catch (error) {
    if (isPostgresError(error, "23505")) {
      throw new CommandRefused(CREATE, `The subdomain "${subdomain}" is already in use.`);
    }
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Correct the governing chapter
// ---------------------------------------------------------------------------

export const CHANGE_CHAPTER = "association.change_chapter";

/** The longest reason staff give for correcting the chapter. */
export const MAX_CHAPTER_REASON_LENGTH = 500;

export interface ChapterCorrection {
  /** The chapter that really governs the Association: "720" or "718". */
  governingChapter: string;
  /** Why it is corrected, as the Mercurius activity entry records it. */
  reason: string;
}

/** What is wrong with a chapter correction, field by field; empty when nothing is. */
export function checkChapterCorrection(input: ChapterCorrection): Partial<Record<keyof ChapterCorrection, string>> {
  const problems: Partial<Record<keyof ChapterCorrection, string>> = {};
  if (!isGoverningChapter(input.governingChapter)) {
    problems.governingChapter = "Choose the chapter that governs the Association.";
  }
  const reason = input.reason.trim();
  if (!reason) problems.reason = "Say why the chapter is being corrected.";
  else if (reason.length > MAX_CHAPTER_REASON_LENGTH) {
    problems.reason = `Keep the reason to ${MAX_CHAPTER_REASON_LENGTH} characters.`;
  }
  return problems;
}

/**
 * Corrects the chapter governing an Association, before or after launch, with a
 * reason, logged as Mercurius activity (D-258). Nothing is unpublished or
 * deleted (D-089, D-260): documents filed in a section the new catalog doesn't
 * have stay where they are until a Manager re-files them, and everything else
 * that follows the chapter reads it afresh. Correcting a condominium to Chapter
 * 720 clears "Contains timeshare units".
 */
export async function changeGoverningChapter(
  services: StaffServices,
  staff: SignedInStaff,
  associationId: string,
  input: ChapterCorrection,
): Promise<{ from: GoverningChapter; to: GoverningChapter }> {
  const problems = Object.values(checkChapterCorrection(input));
  if (problems.length > 0) throw new CommandRefused(CHANGE_CHAPTER, problems.join(" "));
  const to = input.governingChapter as GoverningChapter;

  try {
    return await services.database.transaction(async (tx) => {
      const row = await tx
        .selectFrom("staffConsole.associationSetup")
        .select(["governingChapter", "leftAt", "archivedAt"])
        .where("id", "=", associationId)
        .executeTakeFirst();
      if (!row) throw new CommandRefused(CHANGE_CHAPTER, "There is no such Association.");
      if (row.archivedAt) throw new CommandRefused(CHANGE_CHAPTER, ARCHIVED_DEMO);
      if (row.leftAt) throw new CommandRefused(CHANGE_CHAPTER, READ_ONLY);
      const from = row.governingChapter as GoverningChapter;
      if (from === to) throw new CommandRefused(CHANGE_CHAPTER, `Chapter ${to} already governs the Association.`);
      await sql`
        select staff_console.change_governing_chapter(
          ${staff.id}::uuid, ${services.clock.now()}, ${associationId}::uuid, ${to}, ${input.reason.trim()}
        )
      `.execute(tx);
      return { from, to };
    });
  } catch (error) {
    if (isPostgresError(error, "23514")) {
      throw new CommandRefused(CHANGE_CHAPTER, "Someone else has just changed this Association. Reload the page and try again.");
    }
    throw error;
  }
}

/** Whether any Association holds a subdomain now or held it before (D-065). */
export async function subdomainHeld(tx: Tx, subdomain: string): Promise<boolean> {
  const current = await tx
    .selectFrom("staffConsole.associationSetup")
    .select("id")
    .where("subdomain", "=", subdomain)
    .executeTakeFirst();
  const former = await tx
    .selectFrom("staffConsole.formerSubdomain")
    .select("associationId")
    .where("subdomain", "=", subdomain)
    .executeTakeFirst();
  return current !== undefined || former !== undefined;
}

/** A Manager invitation's link, e-mail and kept copy, ready for a staff_console function to record. */
export interface ConsoleInvitation {
  email: string;
  tokenHash: string;
  expiresAt: Date;
  subject: string;
  /** The copy kept, with the one-time link left out. */
  keptBody: string;
  /** Withheld as a demonstration's (D-151), so never sent. */
  withheld: boolean;
  /** What to send once the transaction commits. */
  send: { to: string[]; subject: string; text: string };
}

/**
 * Checks that an address can be invited to manage the Association and makes the
 * invitation's link and e-mail, with 02's wording, inside a Staff Console
 * transaction. The staff_console function then records it.
 */
export async function prepareConsoleInvitation(
  tx: Tx,
  command: string,
  { now, associationId, email }: { now: Date; associationId: string; email: string },
): Promise<ConsoleInvitation> {
  const { rows } = await sql<{
    associationName: string;
    timeZone: string;
    demo: boolean;
    hasLogin: boolean;
    alreadyManager: boolean;
    fictionalPerson: boolean;
  }>`
    select association_name as "associationName", time_zone as "timeZone", demo, has_login as "hasLogin",
      already_manager as "alreadyManager", fictional_person as "fictionalPerson"
    from staff_console.manager_invitation_facts(${associationId}::uuid, ${email})
  `.execute(tx);
  const facts = rows[0];
  if (!facts) throw new CommandRefused(command, "There is no such Association.");
  refuseMercuriusAddressOnLiveAssociation(command, email, facts.demo);
  if (facts.alreadyManager) throw new CommandRefused(command, `${email} is already a Manager of ${facts.associationName}.`);
  if (facts.fictionalPerson) {
    throw new CommandRefused(command, `${email} belongs to a fictional demo person, who can't sign in.`);
  }

  const { token, tokenHash } = newInvitationToken();
  const expiresAt = invitationExpiry(now);
  const message = managerInvitationEmail({
    email,
    associationName: facts.associationName,
    timeZone: facts.timeZone,
    hasLogin: facts.hasLogin,
    token,
    expiresAt,
  });
  return {
    email,
    tokenHash,
    expiresAt,
    subject: message.subject,
    keptBody: keptCopy(message),
    withheld: withheldAsDemonstration({ demo: facts.demo, to: email, audience: message.audience }),
    send: { to: [email], subject: message.subject, text: message.text },
  };
}

/**
 * Invites a Manager inside a Staff Console transaction, with 02's link and
 * e-mail. Returns the message to send once the transaction commits.
 */
export async function inviteManagerFromConsole(
  tx: Tx,
  { staffId, now, associationId, email }: { staffId: string; now: Date; associationId: string; email: string },
): Promise<{ invitationId: string; pending: PendingEmail | null }> {
  const invitation = await prepareConsoleInvitation(tx, "manager.invite", { now, associationId, email });
  const { rows: written } = await sql<{ invitationId: string; messageId: string | null }>`
    select invitation_id as "invitationId", message_id as "messageId"
    from staff_console.invite_manager(
      ${staffId}::uuid, ${now}, ${associationId}::uuid, ${email}, ${invitation.tokenHash}, ${invitation.expiresAt},
      ${invitation.subject}, ${invitation.keptBody}, ${invitation.withheld}
    )
  `.execute(tx);
  const { invitationId, messageId } = written[0]!;
  return { invitationId, pending: messageId ? { messageId, associationId, email: invitation.send } : null };
}

// ---------------------------------------------------------------------------
// Send a new link for a Manager invitation
// ---------------------------------------------------------------------------

export const RESEND_INVITATION = "manager.resend_invitation";

/**
 * Why staff can't send a new link for an invitation from the Staff Console, or
 * null when they can (D-238). Only while the Association has no Manager who can
 * sign in (D-175), and only for the newest invitation to its address that was
 * neither accepted nor withdrawn by a change of Management Firm (D-177).
 */
export function consoleResendRefusal(
  invitation: Pick<SetupInvitation, "status">,
  managers: Pick<SetupManager, "canSignIn">[],
): string | null {
  switch (invitation.status) {
    case "accepted":
      return "That invitation has been accepted.";
    case "withdrawn":
      return "A change of Management Firm withdrew that invitation, so it is never resent.";
    case "replaced":
      return "A newer invitation has been sent to that address. Send a new link for that one instead.";
  }
  if (managers.some((manager) => manager.canSignIn)) {
    return "The Association has a Manager who can sign in, so resending invitations is theirs to do from the Workspace.";
  }
  return null;
}

/**
 * Sends a new link for a Manager invitation from the Staff Console (D-238): a
 * fresh invitation to the same address with 02's link and e-mail, so the old link
 * stops working, as a resend from the Workspace does (D-068). The new invitation
 * and its Mercurius activity entry, naming the one it replaces, are written in
 * one transaction; the e-mail goes after it commits.
 */
export async function resendManagerInvitationFromConsole(
  services: StaffServices,
  staff: SignedInStaff,
  associationId: string,
  invitationId: string,
): Promise<{ invitationId: string; email: string }> {
  const now = services.clock.now();
  try {
    const { written, email, pending } = await services.database.transaction(async (tx) => {
      const setup = await tx
        .selectFrom("staffConsole.associationSetup")
        .select(["leftAt", "archivedAt"])
        .where("id", "=", associationId)
        .executeTakeFirst();
      if (!setup) throw new CommandRefused(RESEND_INVITATION, "There is no such Association.");
      if (setup.leftAt) throw new CommandRefused(RESEND_INVITATION, READ_ONLY);
      if (setup.archivedAt) throw new CommandRefused(RESEND_INVITATION, ARCHIVED_DEMO);

      const previous = await tx
        .selectFrom("staffConsole.managerInvitation")
        .select(["email", "expiresAt", "accepted", "replaced", "withdrawn"])
        .where("id", "=", invitationId)
        .where("associationId", "=", associationId)
        .executeTakeFirst();
      if (!previous) throw new CommandRefused(RESEND_INVITATION, "There is no such invitation.");
      const status = managerInvitationStatus(
        {
          expiresAt: new Date(previous.expiresAt!),
          accepted: previous.accepted!,
          replaced: previous.replaced!,
          withdrawn: previous.withdrawn!,
        },
        now,
      );
      const managers = (await managersOf(tx, [associationId])).get(associationId) ?? [];
      const refusal = consoleResendRefusal({ status }, managers);
      if (refusal) throw new CommandRefused(RESEND_INVITATION, refusal);

      const email = previous.email!;
      const invitation = await prepareConsoleInvitation(tx, RESEND_INVITATION, { now, associationId, email });
      const { rows } = await sql<{ invitationId: string; messageId: string | null }>`
        select invitation_id as "invitationId", message_id as "messageId"
        from staff_console.resend_manager_invitation(
          ${staff.id}::uuid, ${now}, ${associationId}::uuid, ${invitationId}::uuid, ${invitation.tokenHash},
          ${invitation.expiresAt}, ${invitation.subject}, ${invitation.keptBody}, ${invitation.withheld}
        )
      `.execute(tx);
      const { invitationId: written, messageId } = rows[0]!;
      return { written, email, pending: messageId ? { messageId, associationId, email: invitation.send } : null };
    });
    await deliverFromConsole(services, pending);
    return { invitationId: written, email };
  } catch (error) {
    if (isPostgresError(error, "23514") || isPostgresError(error, "P0002")) {
      throw new CommandRefused(
        RESEND_INVITATION,
        "Someone has just changed this Association's Managers or invitations. Reload the page and try again.",
      );
    }
    throw error;
  }
}

export async function deliverFromConsole(
  services: Pick<StaffServices, "database" | "clock" | "mailer">,
  pending: PendingEmail | null,
) {
  if (!pending) return;
  await deliverRecorded({ transport: services.mailer, clock: services.clock }, [pending], (attempt) =>
    services.database.transaction(async (tx) => {
      await sql`
        select staff_console.record_email_delivery(
          ${attempt.messageId}::uuid, ${attempt.attemptedAt}, ${attempt.outcome}, ${attempt.detail}
        )
      `.execute(tx);
    }),
  );
}
