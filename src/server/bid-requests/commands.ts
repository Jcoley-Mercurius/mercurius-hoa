import { randomUUID } from "node:crypto";

import { sql } from "kysely";

import { CommandRefused, defineCommand, type CommandContext } from "@/server/commands/command";
import { isCalendarDate, optionalText, requiredText } from "@/server/commands/fields";
import type { Tx } from "@/server/db/database";
import type {
  BidRequestState,
  CandidateOutcome,
  CandidateSource,
  CompetitiveBidsAnswer,
  Json,
} from "@/server/db/schema.generated";
import { normaliseEmail } from "@/server/people/addresses";

/**
 * Opening a Bid Request and gathering its Candidates (D-021, D-042, D-043, D-051,
 * D-110). Every command here refuses once a Bid Request is no longer Open;
 * closing, reopening and cancelling are in closing.ts, and the Selection and
 * the signed Contract in selection.ts.
 *
 * Re-bidding a Contract (D-049, D-051) opens a new Bid Request linked to it,
 * with the scope and Scope Lines the Manager confirms, and the Contract's party
 * as its Incumbent.
 *
 * The Manager answers "competitive Bids required?" themselves. The 10% figure (5% for a
 * condominium, D-263) is shown beside the answer and never checks it (L-4).
 */

/** What a Bid Request says about the work (D-042). */
export interface BidRequestDetails {
  title: string;
  /** The free-text scope description. */
  scope: string;
  /** YYYY-MM-DD. Required; advisory once set (D-043). */
  bidDueOn: string;
  /** YYYY-MM-DD, optional. */
  desiredStartOn?: string | null;
  /** The Incumbent's contract end date, YYYY-MM-DD, optional. */
  incumbentContractEndsOn?: string | null;
  competitiveBidsRequired: CompetitiveBidsAnswer;
}

// ---------------------------------------------------------------------------
// Open and edit (D-042, D-051)
// ---------------------------------------------------------------------------

/** Opens a Bid Request, Open from the start, with its Scope Lines in the order given. */
export const openBidRequest = defineCommand<
  { associationId: string; scopeLines: string[] } & BidRequestDetails,
  { bidRequestId: string; scopeLineIds: string[] }
>({
  name: "bid_request.open",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const opened = await insertBidRequest(this.name, context, input, null);
    return {
      output: { bidRequestId: opened.bidRequestId, scopeLineIds: opened.scopeLineIds },
      audit: { bidRequestId: opened.bidRequestId, ...opened.details, scopeLines: opened.lines },
    };
  },
});

/**
 * Re-bids an expiring Contract (D-049, D-051): a new Bid Request, Open, linked
 * to the Contract, with the scope and Scope Lines given (the form starts from
 * what the Contract has, for the Manager to confirm), and the Contract's party
 * added as its Incumbent. The Contract itself is unchanged.
 */
export const rebidContract = defineCommand<
  {
    associationId: string;
    contractId: string;
    scopeLines: string[];
    /** The Incumbent's contact details, if the Manager has them. Its business name is the Contract's party. */
    incumbent?: Omit<CandidateDetails, "source" | "businessName">;
  } & BidRequestDetails,
  { bidRequestId: string; scopeLineIds: string[]; incumbentCandidateId: string }
>({
  name: "bid_request.rebid",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const contract = isId(input.contractId)
      ? await context.tx
          .selectFrom("contractVersion")
          .select("party")
          .where("contractId", "=", input.contractId)
          .orderBy("version", "desc")
          .limit(1)
          .executeTakeFirst()
      : undefined;
    if (!contract) throw new CommandRefused(this.name, "There is no such Contract.");
    const incumbent = candidateFields(this.name, { ...input.incumbent, source: "incumbent", businessName: contract.party });

    const opened = await insertBidRequest(this.name, context, input, input.contractId);
    const incumbentCandidateId = randomUUID();
    await context.tx
      .insertInto("candidate")
      .values({
        id: incumbentCandidateId,
        associationId: context.associationId,
        bidRequestId: opened.bidRequestId,
        createdAt: context.now,
        ...incumbent,
      })
      .execute();
    return {
      output: { bidRequestId: opened.bidRequestId, scopeLineIds: opened.scopeLineIds, incumbentCandidateId },
      audit: {
        bidRequestId: opened.bidRequestId,
        rebidOfContractId: input.contractId,
        ...opened.details,
        scopeLines: opened.lines,
        incumbent: { candidateId: incumbentCandidateId, ...incumbent },
      },
    };
  },
});

/** Opens a Bid Request with its Scope Lines in the order given, linked to the Contract it re-bids, if any. */
async function insertBidRequest(
  command: string,
  { tx, now, associationId }: CommandContext,
  input: { scopeLines: string[] } & BidRequestDetails,
  rebidOfContractId: string | null,
) {
  const details = bidRequestDetails(command, input);
  const lines = input.scopeLines.map((line) => line.trim()).filter((line) => line !== "");
  if (lines.length === 0) {
    throw new CommandRefused(command, "Write at least one Scope Line. Each Bid is marked against them.");
  }

  const bidRequestId = randomUUID();
  await tx.insertInto("bidRequest").values({ id: bidRequestId, associationId, createdAt: now, rebidOfContractId, ...details }).execute();
  const scopeLines = lines.map((description, index) => ({
    id: randomUUID(),
    associationId,
    bidRequestId,
    createdAt: now,
    position: index + 1,
    description,
  }));
  await tx.insertInto("scopeLine").values(scopeLines).execute();
  return { bidRequestId, details, lines, scopeLineIds: scopeLines.map((line) => line.id) };
}

export const editBidRequest = defineCommand<
  { associationId: string; bidRequestId: string; changes: Partial<BidRequestDetails> },
  void
>({
  name: "bid_request.edit",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx }, { bidRequestId, changes }) {
    const current = await openRequest(tx, this.name, bidRequestId);
    const next = bidRequestDetails(this.name, { ...current, ...changes });

    const changed: Record<string, Json> = {};
    for (const [field, value] of Object.entries(next) as [keyof typeof next, Json][]) {
      if (current[field] !== value) changed[field] = { from: current[field], to: value };
    }
    if (Object.keys(changed).length === 0) throw new CommandRefused(this.name, "Nothing would change.");

    await tx.updateTable("bidRequest").set(next).where("id", "=", bidRequestId).execute();
    return { output: undefined, audit: { bidRequestId, changes: changed } };
  },
});

function bidRequestDetails(command: string, details: BidRequestDetails) {
  const answer = details.competitiveBidsRequired;
  if (answer !== "yes" && answer !== "no" && answer !== "unsure") {
    throw new CommandRefused(command, "Answer “Competitive Bids required?”: yes, no or unsure.");
  }
  return {
    title: requiredText(command, "The title", details.title),
    scope: requiredText(command, "The scope", details.scope),
    bidDueOn: calendarDate(command, "The bid due date", details.bidDueOn, true)!,
    desiredStartOn: calendarDate(command, "The desired start date", details.desiredStartOn, false),
    incumbentContractEndsOn: calendarDate(command, "The Incumbent's contract end date", details.incumbentContractEndsOn, false),
    competitiveBidsRequired: answer,
  };
}

function calendarDate(command: string, label: string, value: string | null | undefined, required: boolean) {
  const date = optionalText(value);
  if (!date) {
    if (required) throw new CommandRefused(command, `${label} is required.`);
    return null;
  }
  if (!isCalendarDate(date)) throw new CommandRefused(command, `${label} must be a date such as 2026-12-15.`);
  return date;
}

// ---------------------------------------------------------------------------
// Scope Lines (D-051): edited only while Open
// ---------------------------------------------------------------------------

export const addScopeLine = defineCommand<
  { associationId: string; bidRequestId: string; description: string },
  { scopeLineId: string }
>({
  name: "bid_request.add_scope_line",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, associationId }, input) {
    await openRequest(tx, this.name, input.bidRequestId);
    const description = requiredText(this.name, "The Scope Line", input.description);
    const position = (await currentLines(tx, input.bidRequestId)).length + 1;
    const scopeLineId = randomUUID();
    await tx
      .insertInto("scopeLine")
      .values({ id: scopeLineId, associationId, bidRequestId: input.bidRequestId, createdAt: now, position, description })
      .execute();
    return { output: { scopeLineId }, audit: { bidRequestId: input.bidRequestId, scopeLineId, position, description } };
  },
});

export const editScopeLine = defineCommand<
  { associationId: string; bidRequestId: string; scopeLineId: string; description: string },
  void
>({
  name: "bid_request.edit_scope_line",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx }, input) {
    const line = await currentLine(tx, this.name, input.bidRequestId, input.scopeLineId);
    const description = requiredText(this.name, "The Scope Line", input.description);
    if (description === line.description) throw new CommandRefused(this.name, "Nothing would change.");
    await tx.updateTable("scopeLine").set({ description }).where("id", "=", line.id).execute();
    return {
      output: undefined,
      audit: { bidRequestId: input.bidRequestId, scopeLineId: line.id, from: line.description, to: description },
    };
  },
});

export const moveScopeLine = defineCommand<
  { associationId: string; bidRequestId: string; scopeLineId: string; direction: "up" | "down" },
  void
>({
  name: "bid_request.move_scope_line",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx }, input) {
    const line = await currentLine(tx, this.name, input.bidRequestId, input.scopeLineId);
    const lines = await currentLines(tx, input.bidRequestId);
    const index = lines.findIndex((other) => other.id === line.id);
    const neighbour = lines[input.direction === "up" ? index - 1 : index + 1];
    if (!neighbour) {
      throw new CommandRefused(
        this.name,
        `"${line.description}" is already ${input.direction === "up" ? "first" : "last"}.`,
      );
    }
    // The positions' uniqueness is checked at commit, so the two can swap.
    await tx.updateTable("scopeLine").set({ position: neighbour.position }).where("id", "=", line.id).execute();
    await tx.updateTable("scopeLine").set({ position: line.position }).where("id", "=", neighbour.id).execute();
    return {
      output: undefined,
      audit: { bidRequestId: input.bidRequestId, scopeLineId: line.id, from: line.position, to: neighbour.position },
    };
  },
});

/** Takes a line off the list. Its row is kept, with no position. The last line stays. */
export const removeScopeLine = defineCommand<
  { associationId: string; bidRequestId: string; scopeLineId: string },
  void
>({
  name: "bid_request.remove_scope_line",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx }, input) {
    const line = await currentLine(tx, this.name, input.bidRequestId, input.scopeLineId);
    const lines = await currentLines(tx, input.bidRequestId);
    if (lines.length === 1) {
      throw new CommandRefused(this.name, "A Bid Request keeps at least one Scope Line. Add its replacement first.");
    }
    await tx.updateTable("scopeLine").set({ position: null }).where("id", "=", line.id).execute();
    for (const later of lines.filter((other) => other.position > line.position)) {
      await tx.updateTable("scopeLine").set({ position: later.position - 1 }).where("id", "=", later.id).execute();
    }
    return {
      output: undefined,
      audit: { bidRequestId: input.bidRequestId, scopeLineId: line.id, position: line.position, description: line.description },
    };
  },
});

// ---------------------------------------------------------------------------
// Candidates (D-021, D-043, D-110)
// ---------------------------------------------------------------------------

/** A Vendor the Manager adds: from their own contacts, or as the Incumbent. */
export interface CandidateDetails {
  source: CandidateSource;
  businessName: string;
  contactName?: string | null;
  email?: string | null;
  phone?: string | null;
}

export const addCandidate = defineCommand<
  { associationId: string; bidRequestId: string } & CandidateDetails,
  { candidateId: string }
>({
  name: "bid_request.add_candidate",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, associationId }, input) {
    await openRequest(tx, this.name, input.bidRequestId);
    const fields = candidateFields(this.name, input);

    const same = await matchingCandidate(tx, input.bidRequestId, fields);
    if (same) throw new CommandRefused(this.name, `${same.businessName} is already a Candidate on this Bid Request.`);
    const incumbent = await tx
      .selectFrom("candidate")
      .select("businessName")
      .where("bidRequestId", "=", input.bidRequestId)
      .where("source", "=", "incumbent")
      .executeTakeFirst();
    if (input.source === "incumbent" && incumbent) {
      throw new CommandRefused(this.name, `${incumbent.businessName} is already the Incumbent on this Bid Request.`);
    }

    const candidateId = randomUUID();
    await tx
      .insertInto("candidate")
      .values({ id: candidateId, associationId, bidRequestId: input.bidRequestId, createdAt: now, ...fields })
      .execute();
    return { output: { candidateId }, audit: { bidRequestId: input.bidRequestId, candidateId, ...fields } };
  },
});

/** A Candidate's details, checked: its source, business name and optional contact details. */
function candidateFields(command: string, input: CandidateDetails) {
  if (input.source !== "manager" && input.source !== "incumbent") {
    throw new CommandRefused(command, "A Candidate the Manager adds is from their own contacts or the Incumbent.");
  }
  const businessName = requiredText(command, "The business name", input.businessName);
  let email: string | null = null;
  if (optionalText(input.email)) {
    email = normaliseEmail(input.email!);
    if (!email) throw new CommandRefused(command, "The e-mail address must be an address such as bids@example.com.");
  }
  return { source: input.source, businessName, contactName: optionalText(input.contactName), email, phone: optionalText(input.phone) };
}

/** The outcomes the Manager sets by hand. "Bid received" comes from recording the Bid. */
export type ManualOutcome = Exclude<CandidateOutcome, "bid_received">;

/**
 * Sets the outcome the Manager records by hand. A declined Candidate may carry the
 * reason the Vendor gave (D-242): it goes only with declined, and is cleared when
 * the outcome moves away from it.
 */
export const setCandidateOutcome = defineCommand<
  { associationId: string; bidRequestId: string; candidateId: string; outcome: ManualOutcome; reason?: string | null },
  void
>({
  name: "bid_request.set_candidate_outcome",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx }, input) {
    const candidate = await candidateOn(tx, this.name, input.bidRequestId, input.candidateId);
    // Checked as any outcome: a form can send one the type doesn't allow.
    const outcome = input.outcome as CandidateOutcome;
    if (outcome === "bid_received") {
      throw new CommandRefused(this.name, "A Candidate's outcome becomes Bid received when its Bid is recorded.");
    }
    if (outcome !== "awaiting" && outcome !== "declined" && outcome !== "no_response") {
      throw new CommandRefused(this.name, "A Candidate is awaiting, declined or no response.");
    }
    const reason = optionalText(input.reason);
    if (reason && outcome !== "declined") {
      throw new CommandRefused(this.name, "Only a declined Candidate carries a reason.");
    }
    if (outcome === candidate.outcome && reason === candidate.declinedReason) {
      throw new CommandRefused(this.name, "Nothing would change.");
    }
    await tx.updateTable("candidate").set({ outcome, declinedReason: reason }).where("id", "=", candidate.id).execute();
    return {
      output: undefined,
      audit: {
        bidRequestId: input.bidRequestId,
        candidateId: candidate.id,
        from: candidate.outcome,
        to: outcome,
        ...(reason !== candidate.declinedReason && { reason: { from: candidate.declinedReason, to: reason } }),
      },
    };
  },
});

/**
 * Marks a Candidate Not considered, with the Manager's reason (D-110). It stays on
 * the Bid Request, recorded, and is left out of the Bid Comparison and Bid List.
 */
export const markNotConsidered = defineCommand<
  { associationId: string; bidRequestId: string; candidateId: string; reason: string },
  void
>({
  name: "bid_request.mark_not_considered",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now }, input) {
    const candidate = await candidateOn(tx, this.name, input.bidRequestId, input.candidateId);
    if (candidate.notConsideredAt) {
      throw new CommandRefused(this.name, `${candidate.businessName} is already marked Not considered.`);
    }
    const reason = optionalText(input.reason);
    if (!reason) throw new CommandRefused(this.name, `Give the reason ${candidate.businessName} is not considered.`);
    await tx
      .updateTable("candidate")
      .set({ notConsideredAt: now, notConsideredReason: reason })
      .where("id", "=", candidate.id)
      .execute();
    return { output: undefined, audit: { bidRequestId: input.bidRequestId, candidateId: candidate.id, reason } };
  },
});

// ---------------------------------------------------------------------------
// Reading what a command acts on
// ---------------------------------------------------------------------------

/** A Bid Request in whatever state it is in. */
export async function bidRequestOf(tx: Tx, command: string, bidRequestId: string) {
  const request = await tx
    .selectFrom("bidRequest")
    .select([
      "state",
      "createdAt",
      "title",
      "scope",
      "bidDueOn",
      "desiredStartOn",
      "incumbentContractEndsOn",
      "competitiveBidsRequired",
    ])
    .where("id", "=", bidRequestId)
    .executeTakeFirst();
  if (!request) throw new CommandRefused(command, "There is no such Bid Request.");
  return request;
}

/** Why nothing more can be added once a Bid Request is past Open (D-044). */
export function notOpenProblem(state: Exclude<BidRequestState, "open">): string {
  switch (state) {
    case "bidding_closed":
      return "Bidding on this Bid Request is closed. Reopen bidding, with a reason, to change it.";
    case "selected":
      return "The Board's Selection is recorded, so bidding is closed. Undo the Selection, with a reason, then reopen bidding to change it.";
    case "contracted":
      return "This Bid Request is Contracted, so nothing more can be added.";
    case "cancelled":
      return "This Bid Request is Cancelled.";
  }
}

/** A Bid Request that is still Open: the only state anything here may change. */
export async function openRequest(tx: Tx, command: string, bidRequestId: string) {
  const request = await bidRequestOf(tx, command, bidRequestId);
  if (request.state !== "open") throw new CommandRefused(command, notOpenProblem(request.state));
  return {
    title: request.title,
    scope: request.scope,
    bidDueOn: request.bidDueOn,
    desiredStartOn: request.desiredStartOn,
    incumbentContractEndsOn: request.incumbentContractEndsOn,
    competitiveBidsRequired: request.competitiveBidsRequired,
  };
}

/** The Bid Request's Scope Lines in order, leaving out any taken off. */
export async function currentLines(tx: Tx, bidRequestId: string) {
  const rows = await tx
    .selectFrom("scopeLine")
    .select(["id", "position", "description"])
    .where("bidRequestId", "=", bidRequestId)
    .where("position", "is not", null)
    .orderBy("position")
    .execute();
  return rows.map((row) => ({ ...row, position: row.position! }));
}

async function currentLine(tx: Tx, command: string, bidRequestId: string, scopeLineId: string) {
  await openRequest(tx, command, bidRequestId);
  const line = (await currentLines(tx, bidRequestId)).find((other) => other.id === scopeLineId);
  if (!line) throw new CommandRefused(command, "That Scope Line is not on this Bid Request.");
  return line;
}

/** A Candidate on a Bid Request that is still Open. */
export async function candidateOn(tx: Tx, command: string, bidRequestId: string, candidateId: string) {
  await openRequest(tx, command, bidRequestId);
  const candidate = await tx
    .selectFrom("candidate")
    .select(["id", "businessName", "outcome", "declinedReason", "notConsideredAt"])
    .where("id", "=", candidateId)
    .where("bidRequestId", "=", bidRequestId)
    .executeTakeFirst();
  if (!candidate) throw new CommandRefused(command, "That Candidate is not on this Bid Request.");
  return candidate;
}

/**
 * The Candidate already on the Bid Request that these details name, if any (D-193,
 * D-243): one sharing a business name, e-mail or telephone by the database's own
 * rule, `public.vendor_match_keys`, the one a Referral is checked against. When
 * several match, one matching by name comes first. Any command that sets a
 * Candidate's name, e-mail or phone checks it here, passing that Candidate's own
 * id as `exceptId`.
 */
async function matchingCandidate(
  tx: Tx,
  bidRequestId: string,
  details: { businessName: string; email: string | null; phone: string | null },
  exceptId?: string,
): Promise<{ id: string; businessName: string } | undefined> {
  const keys = sql<string[]>`public.vendor_match_keys(${details.businessName}, ${details.email}, ${details.phone})`;
  let query = tx
    .selectFrom("candidate")
    .select(["id", "businessName"])
    .where("bidRequestId", "=", bidRequestId)
    .where(sql<boolean>`match_keys && ${keys}`)
    .orderBy(sql`exists (select 1 from unnest(match_keys) as key where key like 'name:%' and key = any(${keys}))`, "desc")
    .orderBy("createdAt")
    .orderBy("id");
  if (exceptId) query = query.where("id", "<>", exceptId);
  return query.executeTakeFirst();
}

function isId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
}
