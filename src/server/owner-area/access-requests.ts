import { formatCalendarDate } from "@/lib/format";
import { PROMPT_AFTER_BUSINESS_DAYS, REFUSAL_LABELS, refusalExplanation } from "@/lib/access-requests";
import type { Words } from "@/lib/words";
import { siteStatus } from "@/server/associations/site-status";
import { addDays, isBusinessDay, localDate, localInstant } from "@/server/clock/calendar";
import { CommandRefused, defineCommand, type CommandContext, type RunCommand } from "@/server/commands/command";
import { isCalendarDate, optionalText, requiredText } from "@/server/commands/fields";
import type { Database, Tx } from "@/server/db/database";
import type { AccessRequestChannel, AccessRequestRefusal } from "@/server/db/schema.generated";
import { FileRefused, MAX_FILE_BYTES } from "@/server/files/file-store";
import type { FileType } from "@/server/files/file-types";
import { normaliseEmail } from "@/server/people/addresses";
import { loadRoster } from "@/server/roster/store";
import type { HumanCheck } from "@/server/site/human-check";
import { rosterPersonFacts, type RosterPerson } from "./access";
import { suggestPeople, type MatchablePerson, type Suggestion } from "./access-request-matching";
import {
  associationFacts,
  refuseIneligible,
  refuseUnlessLive,
  sendOwnerInvitation,
  type AssociationFacts,
} from "./invitations";

/**
 * Access Requests (D-057, D-058, D-165). A Parcel Owner asks for Owner Area
 * access on the public form, behind the human check, ticking the ownership
 * statement: their written request (§ 720.303(4)(b)3, L-8). A Manager can also
 * record one that came on paper or by e-mail, with the original attached.
 *
 * The Manager matches each against suggested people on the Roster and grants it
 * (a set-up link is e-mailed), refuses it with a reason (the reason is e-mailed),
 * or holds it awaiting a Roster update. A held request is offered again when the
 * Roster gains someone who matches. Every request and decision is kept, and none
 * is ever Published (D-060, D-092).
 */

/** What the original of a paper or e-mailed request may be: a scan, a photo or a PDF. */
export const ACCESS_REQUEST_FILE_TYPES: readonly FileType[] = ["pdf", "jpeg", "png", "webp"];

/** The ownership statement the public form asks the requester to tick (D-057). */
export function accessRequestStatement(associationName: string, words: Words): string {
  return `I own the ${words.parcel} at this property address and request access to the ${associationName} Owner Area.`;
}

/** What a requester is told who didn't tick the statement. */
function untickedStatement(words: Words): string {
  return `Tick the statement to confirm that you own the ${words.parcel} and request access.`;
}

export interface AccessRequestDetails {
  name: string;
  propertyAddress: string;
  /** The e-mail to use for the login. */
  email: string;
  telephone?: string | null;
}

/** The requester's details, checked. Shared by the form and the Manager's record of a paper request. */
export function readAccessRequestDetails(command: string, input: AccessRequestDetails) {
  const name = requiredText(command, "Your full name", input.name);
  const propertyAddress = requiredText(command, "The property address", input.propertyAddress);
  const typed = requiredText(command, "The e-mail address for your login", input.email);
  const email = normaliseEmail(typed);
  if (!email) throw new CommandRefused(command, `"${typed}" is not an e-mail address.`);
  return { name, propertyAddress, email, telephone: optionalText(input.telephone) };
}

// ---------------------------------------------------------------------------
// The public form (the requester, acting for themselves)
// ---------------------------------------------------------------------------

export interface SubmitAccessRequestInput extends AccessRequestDetails {
  associationId: string;
  /** The statement as shown and ticked: the checkbox's value. Null if not ticked. */
  statement: string | null;
}

/**
 * Records a request from the public form and e-mails the requester a receipt.
 * The human check is made before this runs (requestAccessOnline); the demo seed
 * runs it directly, as the form would.
 */
export const submitAccessRequest = defineCommand<SubmitAccessRequestInput, { accessRequestId: string }>({
  name: "access_request.submit",
  actors: ["person"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { tx, now, associationId } = context;
    const details = readAccessRequestDetails(this.name, input);
    if ((await siteStatus(tx, associationId)) !== "live") {
      throw new CommandRefused(this.name, "This website isn't taking requests at the moment.");
    }
    const association = await associationFacts(tx, associationId);
    const statement = accessRequestStatement(association.name, association.words);
    if (input.statement === null) throw new CommandRefused(this.name, untickedStatement(association.words));
    if (input.statement !== statement) {
      throw new CommandRefused(this.name, "The form has changed since you opened it. Check it and tick the statement again.");
    }

    const { id } = await tx
      .insertInto("accessRequest")
      .values({
        associationId,
        channel: "online",
        recordedAt: now,
        receivedOn: localDate(now, association.timeZone),
        ...details,
        statement,
      })
      .returning("id")
      .executeTakeFirstOrThrow();

    await context.sendEmail({
      kind: "access_request_received",
      to: details.email,
      audience: "other",
      subject: `We've received your request for ${association.name} Owner Area access`,
      text: [
        `${details.name},`,
        "",
        `We've received your request for access to the Owner Area of ${association.name}'s website, for the ${association.words.parcel} at ${details.propertyAddress}.`,
        "",
        `${association.firmName ?? "The management office"} will check it against the Association's Roster of ${association.words.parcelOwners}. If it's granted, we'll e-mail you a link to set up your login; if not, we'll e-mail you why.`,
        "",
        "If you didn't ask for this, you can ignore this e-mail.",
      ].join("\n"),
    });

    // Names, never the e-mail or telephone (D-061).
    return {
      output: { accessRequestId: id },
      audit: { accessRequestId: id, channel: "online", name: details.name, propertyAddress: details.propertyAddress },
    };
  },
});

export type OnlineRequestOutcome =
  | { kind: "sent"; email: string }
  /** The human check didn't pass: the form points to the Management Firm (D-165). */
  | { kind: "human-check-failed" }
  | { kind: "refused"; message: string };

/**
 * The public form's submission: the details are checked first, so a typing
 * problem doesn't use up the check, then the human check, then the request is
 * recorded. Nothing gets around the check (D-165).
 */
export async function requestAccessOnline(
  { run }: { run: RunCommand },
  check: HumanCheck,
  from: { source: string },
  associationId: string,
  input: AccessRequestDetails & {
    statement: string | null;
    token: string;
    /** The Association's words, for the refusal of an unticked statement (D-257). */
    words: Words;
  },
): Promise<OnlineRequestOutcome> {
  let name: string;
  try {
    ({ name } = readAccessRequestDetails(submitAccessRequest.name, input));
  } catch (error) {
    if (error instanceof CommandRefused) return { kind: "refused", message: error.message };
    throw error;
  }
  if (input.statement === null) {
    return { kind: "refused", message: untickedStatement(input.words) };
  }
  if (!(await check.verify(input.token, from.source))) return { kind: "human-check-failed" };
  try {
    await run(submitAccessRequest, { kind: "person", id: crypto.randomUUID(), name }, {
      associationId,
      name: input.name,
      propertyAddress: input.propertyAddress,
      email: input.email,
      telephone: input.telephone,
      statement: input.statement,
    });
  } catch (error) {
    if (error instanceof CommandRefused) return { kind: "refused", message: error.message };
    throw error;
  }
  return { kind: "sent", email: normaliseEmail(input.email)! };
}

// ---------------------------------------------------------------------------
// A paper or e-mailed request (a Manager)
// ---------------------------------------------------------------------------

export interface RecordAccessRequestInput extends AccessRequestDetails {
  associationId: string;
  channel: Exclude<AccessRequestChannel, "online">;
  /** YYYY-MM-DD, on the Association's calendar. Never after today. */
  receivedOn: string;
  /** The original's upload: required (D-057). */
  uploadId: string | null;
}

export const recordAccessRequest = defineCommand<RecordAccessRequestInput, { accessRequestId: string; fileId: string }>({
  name: "access_request.record",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { tx, now, actor, associationId } = context;
    if (input.channel !== "paper" && input.channel !== "email") {
      throw new CommandRefused(this.name, "Say whether the request came on paper or by e-mail.");
    }
    const details = readAccessRequestDetails(this.name, input);
    const { timeZone } = await associationFacts(tx, associationId);
    const receivedOn = input.receivedOn.trim();
    if (!isCalendarDate(receivedOn)) throw new CommandRefused(this.name, "Enter the date the request was received.");
    if (receivedOn > localDate(now, timeZone)) {
      throw new CommandRefused(this.name, "The date received can't be after today.");
    }
    if (!optionalText(input.uploadId)) {
      throw new CommandRefused(
        this.name,
        "Attach the original request: a scan or photo of the letter, or the e-mail saved as a PDF.",
      );
    }
    let file;
    try {
      file = await context.keepUpload({ uploadId: input.uploadId!, types: ACCESS_REQUEST_FILE_TYPES, maxBytes: MAX_FILE_BYTES });
    } catch (error) {
      if (error instanceof FileRefused) throw new CommandRefused(this.name, `The original request: ${error.message}`);
      throw error;
    }

    const { id } = await tx
      .insertInto("accessRequest")
      .values({
        associationId,
        channel: input.channel,
        recordedAt: now,
        receivedOn,
        ...details,
        fileId: file.id,
        recordedById: actor.id,
        recordedByName: actor.name,
      })
      .returning("id")
      .executeTakeFirstOrThrow();

    return {
      output: { accessRequestId: id, fileId: file.id },
      audit: {
        accessRequestId: id,
        channel: input.channel,
        receivedOn,
        name: details.name,
        propertyAddress: details.propertyAddress,
        file: { fileId: file.id, contentType: file.contentType, sizeBytes: file.sizeBytes, sha256: file.sha256 },
      },
    };
  },
});

// ---------------------------------------------------------------------------
// Deciding (a Manager)
// ---------------------------------------------------------------------------

/** The request and its latest decision, refusing one already granted or refused. */
async function undecidedRequest(command: string, tx: Tx, accessRequestId: string) {
  const request = await tx
    .selectFrom("accessRequest")
    .select(["id", "name", "propertyAddress", "email", "receivedOn"])
    .where("id", "=", accessRequestId)
    .executeTakeFirst();
  if (!request) throw new CommandRefused(command, "There is no such Access Request.");
  const final = await tx
    .selectFrom("accessRequestDecision")
    .select("outcome")
    .where("accessRequestId", "=", accessRequestId)
    .where("outcome", "in", ["granted", "refused"])
    .executeTakeFirst();
  if (final) throw new CommandRefused(command, `This request has already been ${final.outcome}.`);
  return request;
}

/** Who decided, as the decision records them. */
function decidedBy({ actor, now, associationId }: CommandContext, accessRequestId: string) {
  return { associationId, accessRequestId, decidedAt: now, decidedById: actor.id, decidedByName: actor.name };
}

export const grantAccessRequest = defineCommand<
  { associationId: string; accessRequestId: string; person: RosterPerson },
  { invitationId: string; token: string }
>({
  name: "access_request.grant",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { tx, associationId } = context;
    const request = await undecidedRequest(this.name, tx, input.accessRequestId);
    await refuseUnlessLive(this.name, tx, associationId);
    const person = await rosterPersonFacts(tx, input.person);
    if (!person) throw new CommandRefused(this.name, "There is no such person on the Roster.");
    const association = await associationFacts(tx, associationId);
    refuseIneligible(this.name, person, association.words);
    if (person.accessId) {
      throw new CommandRefused(
        this.name,
        `${person.name} already has an Owner Area login. If this request is theirs, refuse it as a duplicate.`,
      );
    }

    await tx
      .insertInto("accessRequestDecision")
      .values({
        ...decidedBy(context, request.id),
        outcome: "granted",
        rosterOwnerId: "ownerId" in input.person ? input.person.ownerId : null,
        rosterRepresentativeId: "representativeId" in input.person ? input.person.representativeId : null,
      })
      .execute();
    const sent = await sendOwnerInvitation(this.name, context, association, input.person, person, request.email, request.id);

    return {
      output: { invitationId: sent.invitationId, token: sent.token },
      audit: {
        accessRequestId: request.id,
        requester: request.name,
        grantedTo: person.name,
        onBehalfOf: person.onBehalfOf?.name ?? null,
        invitationId: sent.invitationId,
        expiresAt: sent.expiresAt.toISOString(),
      },
    };
  },
});

export const refuseAccessRequest = defineCommand<
  { associationId: string; accessRequestId: string; reason: AccessRequestRefusal; detail?: string | null },
  void
>({
  name: "access_request.refuse",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { tx, associationId } = context;
    const request = await undecidedRequest(this.name, tx, input.accessRequestId);
    if (!Object.hasOwn(REFUSAL_LABELS, input.reason)) throw new CommandRefused(this.name, "Choose why the request is refused.");
    const detail = optionalText(input.detail);
    if (input.reason === "other" && !detail) {
      throw new CommandRefused(this.name, "Say why the request is refused. The requester is e-mailed it.");
    }

    await tx
      .insertInto("accessRequestDecision")
      .values({ ...decidedBy(context, request.id), outcome: "refused", refusalReason: input.reason, refusalDetail: detail })
      .execute();

    const association = await associationFacts(tx, associationId);
    await context.sendEmail({
      kind: "access_request_refused",
      to: request.email,
      audience: "other",
      subject: `Your request for ${association.name} Owner Area access`,
      text: [
        `${request.name},`,
        "",
        `Your request of ${formatCalendarDate(request.receivedOn)} for access to the Owner Area of ${association.name}'s website, for the ${association.words.parcel} at ${request.propertyAddress}, hasn't been granted.`,
        "",
        refusalExplanation(input.reason, association.words),
        ...(detail ? ["", detail] : []),
        "",
        `If you think this is wrong, contact ${await firmContact(tx, associationId, association)}.`,
      ].join("\n"),
    });

    return {
      output: undefined,
      audit: { accessRequestId: request.id, requester: request.name, reason: input.reason, detail },
    };
  },
});

/** "Bayline Community Management, (239) 555-0142, office@bayline.example.com" */
async function firmContact(tx: Tx, associationId: string, association: AssociationFacts): Promise<string> {
  const firm = await tx
    .selectFrom("association")
    .select(["firmPhone", "firmEmail"])
    .where("id", "=", associationId)
    .executeTakeFirstOrThrow();
  return [association.firmName ?? "the management office", firm.firmPhone, firm.firmEmail].filter(Boolean).join(", ");
}

export const holdAccessRequest = defineCommand<{ associationId: string; accessRequestId: string; note: string }, void>({
  name: "access_request.hold",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { tx, associationId } = context;
    const request = await undecidedRequest(this.name, tx, input.accessRequestId);
    const note = requiredText(this.name, "A note on what you're waiting for", input.note);
    // Who is suggested now, so that someone the Roster gains later is offered (D-058).
    const suggested = suggestPeople(request, await matchablePeople(tx, associationId)).map((s) => s.person.key);

    await tx
      .insertInto("accessRequestDecision")
      .values({ ...decidedBy(context, request.id), outcome: "held", holdNote: note, heldSuggestions: suggested })
      .execute();
    return { output: undefined, audit: { accessRequestId: request.id, requester: request.name, note } };
  },
});

// ---------------------------------------------------------------------------
// The people on the Roster a request could be from
// ---------------------------------------------------------------------------

export interface CandidatePerson extends MatchablePerson {
  person: RosterPerson;
  /** Whether they already have an Owner Area login (D-059). */
  hasLogin: boolean;
}

export function personKey(person: RosterPerson): string {
  return "ownerId" in person ? `owner:${person.ownerId}` : `representative:${person.representativeId}`;
}

/** The person a key names, or null if it names nobody. */
export function personFromKey(key: string): RosterPerson | null {
  const [kind, id] = key.split(":");
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  if (kind === "owner") return { ownerId: id };
  if (kind === "representative") return { representativeId: id };
  return null;
}

/**
 * Everyone the Roster could give access now: owners who are people holding a
 * Parcel, and the current representatives of entity owners holding one.
 */
async function matchablePeople(tx: Tx, associationId: string): Promise<CandidatePerson[]> {
  const roster = await loadRoster(tx, associationId);
  const parcels = new Map(roster.parcels.filter((p) => p.removedAt === null).map((p) => [p.id, p]));
  const grants = await tx
    .selectFrom("ownerAccess")
    .select(["rosterOwnerId", "rosterRepresentativeId"])
    .where("associationId", "=", associationId)
    .execute();
  const withLogin = new Set(
    grants.map((g) => personKey(g.rosterOwnerId ? { ownerId: g.rosterOwnerId } : { representativeId: g.rosterRepresentativeId! })),
  );

  const people: CandidatePerson[] = [];
  for (const owner of roster.owners) {
    const held = roster.holdings
      .filter((h) => h.ownerId === owner.id && parcels.has(h.parcelId))
      .map((h) => parcels.get(h.parcelId)!)
      .map((p) => ({ parcelId: p.parcelId, propertyAddress: p.propertyAddress }));
    if (held.length === 0) continue;
    const persons: { person: RosterPerson; name: string; onBehalfOf: CandidatePerson["onBehalfOf"] }[] =
      owner.representatives.length > 0
        ? owner.representatives.map((rep) => ({
            person: { representativeId: rep.id },
            name: rep.name,
            onBehalfOf: { name: owner.name, basis: rep.basis },
          }))
        : [{ person: { ownerId: owner.id }, name: owner.name, onBehalfOf: null }];
    for (const { person, name, onBehalfOf } of persons) {
      const key = personKey(person);
      people.push({ key, person, name, onBehalfOf, parcels: held, hasLogin: withLogin.has(key) });
    }
  }
  return people;
}

// ---------------------------------------------------------------------------
// Reads for the Workspace
// ---------------------------------------------------------------------------

export type AccessRequestState =
  | { kind: "waiting" }
  | { kind: "held"; heldAt: Date; note: string; decidedBy: string; newMatches: number }
  | { kind: "granted"; decidedAt: Date; decidedBy: string; grantedTo: string }
  | { kind: "refused"; decidedAt: Date; decidedBy: string; reason: AccessRequestRefusal; detail: string | null };

export interface AccessRequestSummary {
  id: string;
  channel: AccessRequestChannel;
  receivedOn: string;
  name: string;
  propertyAddress: string;
  state: AccessRequestState;
  /** Business days since it was received, for one still waiting or held. */
  businessDaysWaiting: number | null;
  /** Waiting or held longer than 5 business days: prompted, never enforced (D-058). */
  overdue: boolean;
  /** Whether someone on the Roster matches on both name and address, and has no login yet. */
  cleanMatch: boolean;
}

export interface AccessRequestList {
  /** Waiting and held, oldest first. */
  open: AccessRequestSummary[];
  /** Granted and refused, latest decision first. */
  decided: AccessRequestSummary[];
  /** The Association's time zone, and today on its calendar. */
  timeZone: string;
  today: string;
}

type RequestRow = Awaited<ReturnType<typeof requestRows>>[number];

function requestRows(tx: Tx, associationId: string) {
  return tx
    .selectFrom("accessRequest")
    .selectAll()
    .where("associationId", "=", associationId)
    .orderBy("receivedOn")
    .orderBy("sequence")
    .execute();
}

async function decisionRows(tx: Tx, associationId: string) {
  const rows = await tx
    .selectFrom("accessRequestDecision as d")
    .leftJoin("rosterOwner as o", "o.id", "d.rosterOwnerId")
    .leftJoin("rosterRepresentative as r", "r.id", "d.rosterRepresentativeId")
    .select([
      "d.id",
      "d.accessRequestId",
      "d.decidedAt",
      "d.decidedByName",
      "d.outcome",
      "d.rosterOwnerId",
      "d.rosterRepresentativeId",
      "d.refusalReason",
      "d.refusalDetail",
      "d.holdNote",
      "d.heldSuggestions",
      "o.name as ownerName",
      "r.name as representativeName",
    ])
    .where("d.associationId", "=", associationId)
    .orderBy("d.decidedAt")
    .orderBy("d.sequence")
    .execute();
  return rows;
}

type DecisionRow = Awaited<ReturnType<typeof decisionRows>>[number];

function stateOf(decisions: DecisionRow[], suggestions: Suggestion<CandidatePerson>[]): AccessRequestState {
  const latest = decisions.at(-1);
  if (!latest) return { kind: "waiting" };
  switch (latest.outcome) {
    case "granted":
      return {
        kind: "granted",
        decidedAt: latest.decidedAt,
        decidedBy: latest.decidedByName,
        grantedTo: latest.representativeName ?? latest.ownerName ?? "",
      };
    case "refused":
      return {
        kind: "refused",
        decidedAt: latest.decidedAt,
        decidedBy: latest.decidedByName,
        reason: latest.refusalReason!,
        detail: latest.refusalDetail,
      };
    case "held": {
      const before = new Set(latest.heldSuggestions ?? []);
      return {
        kind: "held",
        heldAt: latest.decidedAt,
        note: latest.holdNote!,
        decidedBy: latest.decidedByName,
        newMatches: suggestions.filter((s) => !before.has(s.person.key)).length,
      };
    }
  }
}

/** Business days after the day it was received, up to today. */
export function businessDaysSince(receivedOn: string, now: Date, timeZone: string): number {
  const today = localDate(now, timeZone);
  let day = localInstant(receivedOn, "12:00", timeZone);
  let count = 0;
  for (let guard = 0; guard < 3660 && localDate(day, timeZone) < today; guard++) {
    day = addDays(day, 1, timeZone);
    if (isBusinessDay(day, timeZone)) count += 1;
  }
  return count;
}

function summarise(
  row: RequestRow,
  decisions: DecisionRow[],
  people: CandidatePerson[],
  now: Date,
  timeZone: string,
): AccessRequestSummary & { suggestions: Suggestion<CandidatePerson>[] } {
  const suggestions = suggestPeople(row, people);
  const state = stateOf(decisions, suggestions);
  const open = state.kind === "waiting" || state.kind === "held";
  const waited = open ? businessDaysSince(row.receivedOn, now, timeZone) : null;
  return {
    id: row.id,
    channel: row.channel,
    receivedOn: row.receivedOn,
    name: row.name,
    propertyAddress: row.propertyAddress,
    state,
    businessDaysWaiting: waited,
    overdue: waited !== null && waited > PROMPT_AFTER_BUSINESS_DAYS,
    cleanMatch: open && suggestions.some((s) => s.clean && !s.person.hasLogin),
    suggestions,
  };
}

export async function listAccessRequests(database: Database, associationId: string, now: Date): Promise<AccessRequestList> {
  return database.inAssociation(associationId, async (tx) => {
    const { timeZone } = await associationFacts(tx, associationId);
    const [rows, decisions, people] = await Promise.all([
      requestRows(tx, associationId),
      decisionRows(tx, associationId),
      matchablePeople(tx, associationId),
    ]);
    const summaries = rows.map((row): AccessRequestSummary => {
      const { id, channel, receivedOn, name, propertyAddress, state, businessDaysWaiting, overdue, cleanMatch } = summarise(
        row,
        decisions.filter((d) => d.accessRequestId === row.id),
        people,
        now,
        timeZone,
      );
      return { id, channel, receivedOn, name, propertyAddress, state, businessDaysWaiting, overdue, cleanMatch };
    });
    const decidedAt = (s: AccessRequestSummary) =>
      s.state.kind === "granted" || s.state.kind === "refused" ? s.state.decidedAt.getTime() : 0;
    return {
      open: summaries.filter((s) => s.state.kind === "waiting" || s.state.kind === "held"),
      decided: summaries.filter((s) => decidedAt(s) > 0).sort((a, b) => decidedAt(b) - decidedAt(a)),
      timeZone,
      today: localDate(now, timeZone),
    };
  });
}

/** How many requests are waiting or held, for the Workspace's navigation. */
export async function countOpenAccessRequests(database: Database, associationId: string): Promise<number> {
  return database.inAssociation(associationId, async (tx) => {
    const { count } = await tx
      .selectFrom("accessRequest as a")
      .select((eb) => eb.fn.countAll<string>().as("count"))
      .where("a.associationId", "=", associationId)
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom("accessRequestDecision as d")
              .select("d.id")
              .whereRef("d.accessRequestId", "=", "a.id")
              .where("d.outcome", "in", ["granted", "refused"]),
          ),
        ),
      )
      .executeTakeFirstOrThrow();
    return Number(count);
  });
}

/** One suggested person, as the matching screen shows them. */
export interface SuggestedPerson {
  person: RosterPerson;
  /** The owner's Roster page. */
  ownerId: string;
  name: string;
  onBehalfOf: { name: string; basis: string } | null;
  parcels: { parcelId: string; propertyAddress: string }[];
  nameMatch: "exact" | "entity" | null;
  sameSurname: boolean;
  /** The Parcel at the address given, if they hold it. */
  parcelMatch: { parcelId: string; propertyAddress: string } | null;
  clean: boolean;
  hasLogin: boolean;
  /** Suggested since the request was put on hold: the Roster gained them (D-058). */
  newSinceHold: boolean;
}

export interface AccessRequestView extends AccessRequestSummary {
  email: string;
  telephone: string | null;
  recordedAt: Date;
  /** The form's ticked statement, word for word; null for paper or e-mail. */
  statement: string | null;
  /** The original of a paper or e-mailed request. */
  file: { id: string; contentType: string } | null;
  recordedBy: string | null;
  suggestions: SuggestedPerson[];
  /**
   * Everyone else the request could be granted to: people on the Roster holding
   * a Parcel, with no login yet, by name. For a match the suggestions miss.
   */
  others: { key: string; label: string }[];
  /** Every decision, oldest first. */
  history: {
    decidedAt: Date;
    decidedBy: string;
    outcome: "granted" | "refused" | "held";
    description: string;
  }[];
  timeZone: string;
}

export async function viewAccessRequest(
  database: Database,
  associationId: string,
  accessRequestId: string,
  now: Date,
): Promise<AccessRequestView | null> {
  if (!/^[0-9a-f-]{36}$/i.test(accessRequestId)) return null;
  return database.inAssociation(associationId, async (tx) => {
    const row = await tx
      .selectFrom("accessRequest")
      .selectAll()
      .where("id", "=", accessRequestId)
      .executeTakeFirst();
    if (!row) return null;
    const { timeZone } = await associationFacts(tx, associationId);
    const decisions = (await decisionRows(tx, associationId)).filter((d) => d.accessRequestId === row.id);
    const people = await matchablePeople(tx, associationId);
    const { suggestions, ...summary } = summarise(row, decisions, people, now, timeZone);
    const lastHold = decisions.at(-1)?.outcome === "held" ? new Set(decisions.at(-1)!.heldSuggestions ?? []) : null;
    const file = row.fileId
      ? await tx.selectFrom("storedFile").select(["id", "contentType"]).where("id", "=", row.fileId).executeTakeFirst()
      : undefined;

    const ownerIdOf = async (person: RosterPerson) =>
      "ownerId" in person
        ? person.ownerId
        : (
            await tx
              .selectFrom("rosterRepresentative")
              .select("ownerId")
              .where("id", "=", person.representativeId)
              .executeTakeFirstOrThrow()
          ).ownerId;

    return {
      ...summary,
      email: row.email,
      telephone: row.telephone,
      recordedAt: row.recordedAt,
      statement: row.statement,
      file: file ?? null,
      recordedBy: row.recordedByName,
      timeZone,
      others: people
        .filter((p) => !p.hasLogin && !suggestions.some((s) => s.person.key === p.key))
        .map((p) => ({
          key: p.key,
          label: `${p.name}${p.onBehalfOf ? ` (for ${p.onBehalfOf.name})` : ""}: ${p.parcels.map((x) => x.propertyAddress).join("; ")}`,
        }))
        .sort((a, b) => a.label.localeCompare(b.label)),
      suggestions: await Promise.all(
        suggestions.map(async (s) => ({
          person: s.person.person,
          ownerId: await ownerIdOf(s.person.person),
          name: s.person.name,
          onBehalfOf: s.person.onBehalfOf,
          parcels: s.person.parcels,
          nameMatch: s.name,
          sameSurname: s.sameSurname,
          parcelMatch: s.parcel,
          clean: s.clean,
          hasLogin: s.person.hasLogin,
          newSinceHold: lastHold !== null && !lastHold.has(s.person.key),
        })),
      ),
      history: decisions.map((d) => ({
        decidedAt: d.decidedAt,
        decidedBy: d.decidedByName,
        outcome: d.outcome,
        description:
          d.outcome === "granted"
            ? `Granted to ${d.representativeName ?? d.ownerName}. A set-up link was e-mailed.`
            : d.outcome === "refused"
              ? `Refused: ${REFUSAL_LABELS[d.refusalReason!]}.${d.refusalDetail ? ` ${d.refusalDetail}` : ""} The reason was e-mailed.`
              : `Put on hold: ${d.holdNote}`,
      })),
    };
  });
}
