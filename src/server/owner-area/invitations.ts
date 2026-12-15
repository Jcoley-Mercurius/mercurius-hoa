import { randomBytes } from "node:crypto";

import { hashPassword } from "better-auth/crypto";
import { sql } from "kysely";

import { wordsFor, type Words } from "@/lib/words";
import type { GoverningChapter } from "@/server/associations/governing-chapter";
import { siteStatus } from "@/server/associations/site-status";
import { associationWords } from "@/server/associations/words";
import { CommandRefused, defineCommand, type CommandContext } from "@/server/commands/command";
import type { Database, Tx } from "@/server/db/database";
import { siteOrigin } from "@/server/env";
import { isFictionalAddress, normaliseEmail } from "@/server/people/addresses";
import { invitationExpiry, invitationStatus, type InvitationStatus } from "@/server/people/invitation-status";
import {
  formatExpiry,
  hashInvitationToken,
  loginForEmail,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  refuseSharedMailbox,
} from "@/server/people/invitations";
import { loadRoster } from "@/server/roster/store";
import { rosterPersonFacts, suspensionInForce, type RosterPerson, type RosterPersonFacts } from "./access";
import { personKey, readBulkInvite, type BulkInviteContext, type BulkInvitePlan } from "./bulk-invite-csv";
import { ownershipStatement } from "./statement";

/**
 * Inviting a person on the Roster to the Owner Area, and their accepting (D-057,
 * D-059). A Manager invites one owner, or one representative of an entity
 * owner, at an address they choose: often the notice e-mail on file, but it is
 * stored only on the invitation, as access history, and is never consent (D-146).
 *
 * The link opens on the Association's own address, where the person ticks the
 * ownership statement (their written request) and sets a password, or, if the
 * address already has a login, signs in with it. One login per person (D-059).
 * Like a Manager invitation, it lasts 7 days and a newer one replaces it.
 */

/** Where an owner invitation's link opens: the Association's own address (D-065). */
export function ownerInvitationLink(subdomain: string, token: string): string {
  return `${siteOrigin(subdomain)}/invitation/${token}`;
}

// ---------------------------------------------------------------------------
// Invite (a Manager)
// ---------------------------------------------------------------------------

export interface InviteOwnerInput {
  associationId: string;
  person: RosterPerson;
  email: string;
}

/**
 * The token is returned only so the demo seed can accept on a fictional
 * owner's behalf, as it does for a presenter; the Workspace never shows it.
 */
export const inviteOwner = defineCommand<InviteOwnerInput, { invitationId: string; token: string }>({
  name: "owner_area.invite",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const email = normaliseEmail(input.email);
    if (!email) throw new CommandRefused(this.name, `"${input.email.trim()}" is not an e-mail address.`);

    const association = await associationFacts(context.tx, context.associationId);
    await refuseUnlessLive(this.name, context.tx, context.associationId);
    const person = await rosterPersonFacts(context.tx, input.person);
    if (!person) throw new CommandRefused(this.name, "There is no such person on the Roster.");
    refuseIneligible(this.name, person, association.words);
    if (person.accessId) throw new CommandRefused(this.name, `${person.name} already has an Owner Area login.`);

    const sent = await sendOwnerInvitation(this.name, context, association, input.person, person, email);

    // The address stays on the invitation (D-146). The audit entry names the
    // person but not the address, which may be their Roster notice e-mail (D-061).
    return {
      output: sent,
      audit: {
        invitationId: sent.invitationId,
        person: person.name,
        onBehalfOf: person.onBehalfOf?.name ?? null,
        expiresAt: sent.expiresAt.toISOString(),
      },
    };
  },
});

export async function refuseUnlessLive(command: string, tx: Tx, associationId: string) {
  if ((await siteStatus(tx, associationId)) !== "live") {
    throw new CommandRefused(
      command,
      "The website isn't live, and the invitation link opens on it. Launch the website, then invite owners.",
    );
  }
}

/**
 * Records one invitation and e-mails its link. The caller has checked the person
 * may be invited. For a granted Access Request, it is the set-up link (D-058),
 * naming the request, and its e-mail says the request was granted.
 */
export async function sendOwnerInvitation(
  command: string,
  { tx, now, associationId, sendEmail }: CommandContext,
  association: AssociationFacts,
  rosterPerson: RosterPerson,
  person: RosterPersonFacts,
  email: string,
  accessRequestId: string | null = null,
): Promise<{ invitationId: string; token: string; expiresAt: Date }> {
  refuseSharedMailbox(command, email);
  // A fictional person's login can't sign in, so it can't accept for itself:
  // only a demo's seed, acting for them, invites one (D-150).
  const login = await loginForEmail(tx, email);
  if (login?.signInDisabled && !(association.demo && isFictionalAddress(email))) {
    throw new CommandRefused(command, `${email} belongs to a fictional demo person, who can't sign in.`);
  }

  const token = randomBytes(32).toString("base64url");
  const expiresAt = invitationExpiry(now);
  const { id: invitationId } = await tx
    .insertInto("ownerInvitation")
    .values({
      associationId,
      rosterOwnerId: "ownerId" in rosterPerson ? rosterPerson.ownerId : null,
      rosterRepresentativeId: "representativeId" in rosterPerson ? rosterPerson.representativeId : null,
      email,
      tokenHash: hashInvitationToken(token),
      invitedAt: now,
      expiresAt,
      accessRequestId,
    })
    .returning("id")
    .executeTakeFirstOrThrow();

  const link = ownerInvitationLink(association.subdomain, token);
  const contact = association.firmName ?? "your community's management office";
  await sendEmail({
    kind: accessRequestId ? "access_request_granted" : "owner_invitation",
    to: email,
    audience: "other",
    subject: accessRequestId
      ? `Your ${association.name} Owner Area access is ready to set up`
      : `Your invitation to the ${association.name} Owner Area`,
    text: [
      `${person.name},`,
      "",
      accessRequestId
        ? `Your request for access to the Owner Area of ${association.name}'s website has been granted. The Owner Area is where the Association's official documents are posted for ${association.words.parcelOwners}.`
        : `You're invited to the Owner Area of ${association.name}'s website, where the Association's official documents are posted for ${association.words.parcelOwners}.`,
      "",
      login
        ? "You already have a Mercurius HOA login with this address. Open this link and sign in to accept:"
        : `Open this link to accept. You'll confirm that you own your ${association.words.parcel} and choose a password:`,
      link,
      "",
      `The link works once and expires on ${formatExpiry(expiresAt, association.timeZone)}. If it expires, ask ${contact} for a new one.`,
      "",
      "The login is for you alone. Accepting doesn't sign you up for notices by e-mail.",
      "",
      "If you weren't expecting this, you can ignore this e-mail.",
    ].join("\n"),
    oneTimeLinks: [link],
  });
  return { invitationId, token, expiresAt };
}

// ---------------------------------------------------------------------------
// Invite in bulk, from the bulk-invite CSV (a Manager, D-146)
// ---------------------------------------------------------------------------

/** What the bulk-invite screen shows for a file, before anything is sent. */
export interface BulkInvitePreview extends BulkInvitePlan {
  /** Why nothing can be sent at all, such as the website not being live. */
  blocked: string | null;
}

async function bulkInviteContext(tx: Tx, associationId: string, now: Date): Promise<BulkInviteContext> {
  const roster = await loadRoster(tx, associationId);
  const grants = await tx
    .selectFrom("ownerAccess")
    .select(["rosterOwnerId", "rosterRepresentativeId"])
    .where("associationId", "=", associationId)
    .execute();
  const open = await invitationsWithFacts(tx, associationId).execute();
  const key = (row: { rosterOwnerId: string | null; rosterRepresentativeId: string | null }) =>
    personKey(row.rosterOwnerId ? { ownerId: row.rosterOwnerId } : { representativeId: row.rosterRepresentativeId! });
  return {
    roster,
    withLogin: new Set(grants.map(key)),
    invitedOpen: new Set(open.filter((row) => asInvitation(row, now).status === "open").map(key)),
    words: await associationWords(tx, associationId),
  };
}

export async function previewBulkInvite(
  database: Database,
  associationId: string,
  csv: string,
  now: Date,
): Promise<BulkInvitePreview> {
  return database.inAssociation(associationId, async (tx) => {
    const plan = readBulkInvite(csv, await bulkInviteContext(tx, associationId, now));
    const live = (await siteStatus(tx, associationId)) === "live";
    return {
      ...plan,
      blocked: live ? null : "The website isn't live, and invitation links open on it. Launch the website, then invite owners.",
    };
  });
}

export interface BulkInviteInput {
  associationId: string;
  /** The CSV's text, as previewed. */
  csv: string;
  /** How many invitations the preview showed: a Roster that changed since is refused. */
  expected: number;
}

/**
 * Sends every invitation a clean bulk-invite file names, in one go. People who
 * already have a login are left out. The Roster is unchanged (D-146).
 */
export const bulkInviteOwners = defineCommand<BulkInviteInput, { invited: number }>({
  name: "owner_area.bulk_invite",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { tx, associationId } = context;
    await refuseUnlessLive(this.name, tx, associationId);
    const plan = readBulkInvite(input.csv, await bulkInviteContext(tx, associationId, context.now));
    if (plan.problems.length > 0) {
      const count = plan.problems.length;
      throw new CommandRefused(
        this.name,
        `The file has ${count} ${count === 1 ? "problem" : "problems"}. Fix ${count === 1 ? "it" : "them"} and check it again.`,
      );
    }
    if (plan.invitations.length === 0) {
      throw new CommandRefused(this.name, "Everyone in the file already has a login. There is nobody to invite.");
    }
    if (plan.invitations.length !== input.expected) {
      throw new CommandRefused(
        this.name,
        "The Roster or the logins have changed since this preview. Check the file again to see who it would invite now.",
      );
    }

    const association = await associationFacts(tx, associationId);
    const sent: { invitationId: string; person: string; onBehalfOf: string | null; emailFrom: string }[] = [];
    for (const invitation of plan.invitations) {
      const person = (await rosterPersonFacts(tx, invitation.person))!;
      const { invitationId } = await sendOwnerInvitation(
        this.name,
        context,
        association,
        invitation.person,
        person,
        invitation.email,
      );
      sent.push({ invitationId, person: invitation.name, onBehalfOf: invitation.onBehalfOf, emailFrom: invitation.emailFrom });
    }

    // Names and where each address came from; never the addresses (D-061).
    return {
      output: { invited: sent.length },
      audit: {
        rows: plan.rowCount,
        invited: sent,
        alreadyHaveLogin: plan.alreadyHaveLogin.map((p) => (p.onBehalfOf ? `${p.name} (for ${p.onBehalfOf})` : p.name)),
      },
    };
  },
});

export function refuseIneligible(command: string, person: RosterPersonFacts, words: Words) {
  switch (person.ineligible) {
    case null:
      return;
    case "entity":
      throw new CommandRefused(
        command,
        `${person.name} is an entity. Invite one of its representatives; each has their own login (D-059).`,
      );
    case "representative_ended":
      throw new CommandRefused(command, `${person.name} no longer represents ${person.onBehalfOf?.name}.`);
    case "no_parcel":
      throw new CommandRefused(
        command,
        person.onBehalfOf
          ? `${person.onBehalfOf.name} holds no ${words.parcel} on the Roster, so ${person.name} can't have Owner Area access.`
          : `${person.name} holds no ${words.parcel} on the Roster, so can't have Owner Area access.`,
      );
  }
}

// ---------------------------------------------------------------------------
// Accept (the invited person, acting for themselves)
// ---------------------------------------------------------------------------

export type NewOwnerLogin =
  | { kind: "password"; password: string }
  /** A fictional person in a demo (D-150, D-151): a login that can never sign in. The seed's only. */
  | { kind: "fictional" };

export interface AcceptOwnerInvitationInput {
  associationId: string;
  token: string;
  /** The ownership statement as shown to the person and ticked by them; null if not ticked. */
  statement: string | null;
  /** For an address with no login yet. Omitted when an existing login accepts. */
  newLogin?: NewOwnerLogin;
}

/**
 * Records the written request and grants access (D-057). The actor is the
 * person accepting: for a new login, the caller chooses its id and the command
 * creates it; for an existing login, the actor is that login.
 */
export const acceptOwnerInvitation = defineCommand<AcceptOwnerInvitationInput, { personId: string }>({
  name: "owner_area.accept_invitation",
  actors: ["person"],
  associationId: (input) => input.associationId,
  async execute({ tx, actor, now, associationId }, input) {
    const invitation = await invitationByToken(tx, associationId, input.token, now);
    if (!invitation) throw new CommandRefused(this.name, "This invitation link isn't valid.");
    refuseUnlessOpen(this.name, invitation.status);

    const association = await associationFacts(tx, associationId);
    const person = await rosterPersonFacts(tx, invitation.person);
    if (!person || person.ineligible) {
      throw new CommandRefused(
        this.name,
        `The Roster no longer shows you as owning a ${association.words.parcel} in ${association.name}. Contact ${association.firmName ?? "the management office"}.`,
      );
    }
    if (person.accessId) throw new CommandRefused(this.name, `${person.name} already has an Owner Area login.`);

    const statement = statementFor(association, person);
    if (input.statement === null) {
      throw new CommandRefused(
        this.name,
        `Tick the statement to confirm that you own the ${association.words.parcel} and request access.`,
      );
    }
    if (input.statement !== statement) {
      throw new CommandRefused(
        this.name,
        "The Roster changed while this page was open. Check your details and tick the statement again.",
      );
    }

    refuseSharedMailbox(this.name, invitation.email);
    const login = await loginForEmail(tx, invitation.email);
    let newLogin: NewOwnerLogin["kind"] | null = null;
    if (login) {
      if (input.newLogin) {
        throw new CommandRefused(this.name, `${invitation.email} already has a login. Sign in to accept.`);
      }
      if (login.id !== actor.id) {
        throw new CommandRefused(
          this.name,
          `This invitation is for ${invitation.email}. Sign in with that login to accept it.`,
        );
      }
    } else {
      if (!input.newLogin) throw new CommandRefused(this.name, `${invitation.email} has no login yet.`);
      if (input.newLogin.kind === "fictional") {
        if (!association.demo || !isFictionalAddress(invitation.email)) {
          throw new CommandRefused(this.name, "Only a fictional person in a demo has a login that can't sign in.");
        }
        await sql`select people.create_fictional_person(${actor.id}::uuid, ${person.name}, ${invitation.email}, ${now})`.execute(tx);
      } else {
        const { password } = input.newLogin;
        if (password.length < MIN_PASSWORD_LENGTH) {
          throw new CommandRefused(this.name, `Choose a password of at least ${MIN_PASSWORD_LENGTH} characters.`);
        }
        if (password.length > MAX_PASSWORD_LENGTH) {
          throw new CommandRefused(this.name, `Choose a password of at most ${MAX_PASSWORD_LENGTH} characters.`);
        }
        await sql`
          select people.create_login(
            ${actor.id}::uuid, ${person.name}, ${invitation.email}, ${null}, ${await hashPassword(password)}, ${now}
          )
        `.execute(tx);
      }
      newLogin = input.newLogin.kind;
    }

    await tx
      .insertInto("ownerAccess")
      .values({
        associationId,
        personId: actor.id,
        rosterOwnerId: "ownerId" in invitation.person ? invitation.person.ownerId : null,
        rosterRepresentativeId: "representativeId" in invitation.person ? invitation.person.representativeId : null,
        grantedAt: now,
        invitationId: invitation.id,
        ownershipStatement: statement,
      })
      .execute();

    return {
      output: { personId: actor.id },
      audit: {
        invitationId: invitation.id,
        person: person.name,
        onBehalfOf: person.onBehalfOf?.name ?? null,
        newLogin,
        statement,
      },
    };
  },
});

function statementFor(association: { name: string; words: Words }, person: RosterPersonFacts): string {
  return ownershipStatement({
    associationName: association.name,
    onBehalfOf: person.onBehalfOf,
    parcelIds: person.parcels.map((parcel) => parcel.parcelId),
    words: association.words,
  });
}

function refuseUnlessOpen(command: string, status: InvitationStatus) {
  switch (status) {
    case "open":
      return;
    case "accepted":
      throw new CommandRefused(command, "This invitation has already been accepted. Sign in instead.");
    case "replaced":
      throw new CommandRefused(command, "A newer invitation has been sent. Use the link in the latest e-mail.");
    case "expired":
      throw new CommandRefused(command, "This invitation has expired. Ask the management office to send a new one.");
  }
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export type AssociationFacts = Awaited<ReturnType<typeof associationFacts>>;

export async function associationFacts(tx: Tx, associationId: string) {
  const row = await tx
    .selectFrom("association")
    .select(["legalName", "displayName", "demo", "timeZone", "subdomain", "firmName", "governingChapter"])
    .where("id", "=", associationId)
    .executeTakeFirstOrThrow();
  return {
    name: row.displayName ?? row.legalName,
    /** The words its copy uses for Parcel and Parcel Owner (D-257). */
    words: wordsFor(row.governingChapter as GoverningChapter),
    demo: row.demo,
    timeZone: row.timeZone,
    subdomain: row.subdomain,
    firmName: row.firmName,
  };
}

interface InvitationRow {
  id: string;
  email: string;
  /** The Access Request whose grant sent it, if any (D-058). */
  accessRequestId: string | null;
  invitedAt: Date;
  expiresAt: Date;
  person: RosterPerson;
  status: InvitationStatus;
}

/** An Association's owner invitations, with whether each was accepted or replaced. */
function invitationsWithFacts(tx: Tx, associationId: string) {
  return tx
    .selectFrom("ownerInvitation as i")
    .select((eb) => [
      "i.id",
      "i.email",
      "i.invitedAt",
      "i.expiresAt",
      "i.rosterOwnerId",
      "i.rosterRepresentativeId",
      "i.accessRequestId",
      eb
        .exists(eb.selectFrom("ownerAccess as a").select("a.id").whereRef("a.invitationId", "=", "i.id"))
        .$castTo<boolean>()
        .as("accepted"),
      eb
        .exists(
          eb
            .selectFrom("ownerInvitation as later")
            .select("later.id")
            .whereRef("later.associationId", "=", "i.associationId")
            .where((later) =>
              later.or([
                later("later.rosterOwnerId", "=", later.ref("i.rosterOwnerId")),
                later("later.rosterRepresentativeId", "=", later.ref("i.rosterRepresentativeId")),
              ]),
            )
            .whereRef("later.sequence", ">", "i.sequence"),
        )
        .$castTo<boolean>()
        .as("replaced"),
    ])
    .where("i.associationId", "=", associationId);
}

function asInvitation(
  row: {
    id: string;
    email: string;
    invitedAt: Date;
    expiresAt: Date;
    rosterOwnerId: string | null;
    rosterRepresentativeId: string | null;
    accessRequestId: string | null;
    accepted: boolean;
    replaced: boolean;
  },
  now: Date,
): InvitationRow {
  return {
    id: row.id,
    email: row.email,
    accessRequestId: row.accessRequestId,
    invitedAt: row.invitedAt,
    expiresAt: row.expiresAt,
    person: row.rosterOwnerId ? { ownerId: row.rosterOwnerId } : { representativeId: row.rosterRepresentativeId! },
    status: invitationStatus(row, now),
  };
}

async function invitationByToken(tx: Tx, associationId: string, token: string, now: Date) {
  const row = await invitationsWithFacts(tx, associationId)
    .where("i.tokenHash", "=", hashInvitationToken(token))
    .executeTakeFirst();
  return row ? asInvitation(row, now) : null;
}

/** What the invitation page shows before anyone acts on a link. */
export interface OwnerInvitationView {
  email: string;
  status: InvitationStatus;
  /** Whether it is the set-up link of a granted Access Request (D-058). */
  fromAccessRequest: boolean;
  name: string;
  onBehalfOf: { name: string; basis: string } | null;
  parcels: { parcelId: string; propertyAddress: string }[];
  /** The statement to tick, or null when the Roster no longer gives them access. */
  statement: string | null;
  /** The login the address already has, if any: they sign in with it to accept. */
  existingLoginId: string | null;
}

export async function viewOwnerInvitation(
  database: Database,
  associationId: string,
  token: string,
  now: Date,
): Promise<OwnerInvitationView | null> {
  return database.inAssociation(associationId, async (tx) => {
    const invitation = await invitationByToken(tx, associationId, token, now);
    if (!invitation) return null;
    const person = await rosterPersonFacts(tx, invitation.person);
    if (!person) return null;
    const association = await associationFacts(tx, associationId);
    const login = await loginForEmail(tx, invitation.email);
    return {
      email: invitation.email,
      status: invitation.status,
      fromAccessRequest: invitation.accessRequestId !== null,
      name: person.name,
      onBehalfOf: person.onBehalfOf,
      parcels: person.parcels,
      statement: person.ineligible ? null : statementFor(association, person),
      existingLoginId: login?.id ?? null,
    };
  });
}

/** Owner Area access for one person on the Roster, as the Manager sees it. */
export interface RosterPersonAccess {
  person: RosterPerson;
  name: string;
  /** The basis, for a representative. */
  basis: string | null;
  /** Their login, if they have accepted: its e-mail shown beside the notice e-mail (D-059). */
  login: {
    personId: string;
    email: string;
    grantedAt: Date;
    /** Whether it gives access now: the Roster gives it, and it isn't suspended. */
    active: boolean;
    /** The Manager's suspension in force, if any (D-060). */
    suspension: { suspendedAt: Date; reason: string } | null;
    /** Whether it signs in with an authenticator app, which a Manager can reset (D-126). */
    twoFactorEnabled: boolean;
  } | null;
  /** The latest invitation, if any. */
  invitation: { email: string; invitedAt: Date; expiresAt: Date; status: InvitationStatus } | null;
  /** Why they can't be invited, if they can't: see RosterPersonFacts. */
  ineligible: RosterPersonFacts["ineligible"];
}

/**
 * Owner Area access for an owner on the Roster: for an owner who is a person,
 * theirs; for an entity, each current representative's.
 */
export async function ownerAreaAccessForOwner(
  database: Database,
  associationId: string,
  ownerId: string,
  now: Date,
): Promise<RosterPersonAccess[]> {
  return database.inAssociation(associationId, async (tx) => {
    const representatives = await tx
      .selectFrom("rosterRepresentative")
      .select(["id", "basis"])
      .where("ownerId", "=", ownerId)
      .where("endedAt", "is", null)
      .orderBy("addedAt")
      .orderBy("sequence")
      .execute();
    const people: { person: RosterPerson; basis: string | null }[] =
      representatives.length > 0
        ? representatives.map((rep) => ({ person: { representativeId: rep.id }, basis: rep.basis }))
        : [{ person: { ownerId }, basis: null }];

    const result: RosterPersonAccess[] = [];
    for (const { person, basis } of people) {
      const facts = await rosterPersonFacts(tx, person);
      if (!facts) continue;
      const latest = await invitationsWithFacts(tx, associationId)
        .where((eb) =>
          "ownerId" in person
            ? eb("i.rosterOwnerId", "=", person.ownerId)
            : eb("i.rosterRepresentativeId", "=", person.representativeId),
        )
        .orderBy("i.invitedAt", "desc")
        .orderBy("i.sequence", "desc")
        .limit(1)
        .executeTakeFirst();
      let login: RosterPersonAccess["login"] = null;
      if (facts.accessId) {
        const access = await tx
          .selectFrom("ownerAccess")
          .select(["personId", "grantedAt"])
          .where("id", "=", facts.accessId)
          .executeTakeFirstOrThrow();
        const { rows } = await sql<{ email: string; twoFactorEnabled: boolean }>`
          select p.email, people.second_factor_enabled(p.id) as "twoFactorEnabled"
          from people.person(${access.personId}::uuid) p
        `.execute(tx);
        const suspension = await suspensionInForce(tx, associationId, access.personId);
        login = {
          personId: access.personId,
          email: rows[0]?.email ?? "",
          grantedAt: access.grantedAt,
          active: facts.ineligible === null && suspension === null,
          suspension: suspension && { suspendedAt: suspension.suspendedAt, reason: suspension.reason },
          twoFactorEnabled: rows[0]?.twoFactorEnabled ?? false,
        };
      }
      const invitation = latest ? asInvitation(latest, now) : null;
      result.push({
        person,
        name: facts.name,
        basis,
        login,
        invitation: invitation && {
          email: invitation.email,
          invitedAt: invitation.invitedAt,
          expiresAt: invitation.expiresAt,
          status: invitation.status,
        },
        ineligible: facts.ineligible,
      });
    }
    return result;
  });
}
