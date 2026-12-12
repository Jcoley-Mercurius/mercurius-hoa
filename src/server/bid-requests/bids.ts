import { randomUUID } from "node:crypto";

import { localDate } from "@/server/clock/calendar";
import { CommandRefused, defineCommand, type CommandContext } from "@/server/commands/command";
import { isCalendarDate, optionalText, requiredText } from "@/server/commands/fields";
import type { Tx } from "@/server/db/database";
import type {
  BidChannel,
  BidStatement,
  GeneralLiabilityCover,
  PriceBasis,
  ScopeLineMark,
  WorkersCompCover,
} from "@/server/db/schema.generated";
import { FileRefused, MAX_FILE_BYTES, type StoredFile } from "@/server/files/file-store";
import type { FileType } from "@/server/files/file-types";
import { annualEquivalentCents, isLate, possibleDuplicates } from "./bid-maths";
import { bidRequestOf, currentLines, notOpenProblem, openRequest } from "./commands";
import { currentCloseDate, prepareBidListVersion } from "./closing";

/**
 * Recording a Bid on the one structured form, with its original file (D-043,
 * D-052, D-108), and attaching scope documents to a Bid Request (D-042).
 *
 * A Bid is the versions of one Candidate's Bid. Recording one is always a new
 * version: a revised price, or a correction, with its reason. Every version is
 * kept (D-043). A Bid received after the due date is recorded all the same, and
 * read as late (D-131). Closing stops new Bids (D-044): after close, only a
 * correction to a Bid already recorded is taken, as a new version with its
 * reason, and the Bid List gets a new version (D-046).
 *
 * Bid files and scope documents are PDFs and take the file store's one path
 * (D-123). Bid files are never checked for accessibility (D-159).
 */

/** A Bid's original file is a PDF, whoever records it. */
export const BID_FILE_TYPES: readonly FileType[] = ["pdf"];

/** One Scope Line as the Bid marks it (D-052). Lines left out are not stated. */
export interface ScopeLineMarkInput {
  scopeLineId: string;
  mark: ScopeLineMark;
  /** A short note with Included; the amount or rate with Extra cost. */
  note?: string | null;
}

/**
 * The D-052 form. Text fields left empty are recorded as not given. The Manager's
 * note on the Bid is kept apart from its versions, with writeComparisonNote (D-053).
 */
export interface BidForm {
  /**
   * The original file's upload. Required for the first version; a later version
   * without one keeps the file of the version before it.
   */
  uploadId?: string | null;
  /** YYYY-MM-DD, on the Association's calendar. Never after today. */
  receivedOn: string;
  channel: BidChannel;
  /** Whole cents. Only a Bid of unit rates alone may name no amount. */
  amountCents: number | null;
  priceBasis: PriceBasis;
  /** The term offered, in months. */
  termMonths?: number | null;
  /** The start date offered, YYYY-MM-DD. */
  startOn?: string | null;
  thirtyDayCancellation: BidStatement;
  generalLiability: GeneralLiabilityCover;
  generalLiabilityExpiresOn?: string | null;
  workersComp: WorkersCompCover;
  workersCompExpiresOn?: string | null;
  scopeLines: ScopeLineMarkInput[];
  priceTerms?: string | null;
  beyondScope?: string | null;
  otherExclusions?: string | null;
  licencesStated?: string | null;
  /** Why there is a new version. Required from the second; the first has none. */
  reason?: string | null;
}

const CHANNELS: readonly BidChannel[] = ["email", "paper", "other"];
const BASES: readonly PriceBasis[] = ["per_year", "per_month", "one_time", "unit_rates"];
const STATEMENTS: readonly BidStatement[] = ["yes", "no", "not_stated"];
const LIABILITY: readonly GeneralLiabilityCover[] = ["on_file", "not_provided"];
const WORKERS_COMP: readonly WorkersCompCover[] = ["on_file", "exemption_on_file", "not_provided"];
const MARKS: readonly ScopeLineMark[] = ["included", "excluded", "extra_cost", "not_stated"];

export const recordBid = defineCommand<
  { associationId: string; bidRequestId: string; candidateId: string } & BidForm,
  { bidVersionId: string; version: number; fileId: string }
>({
  name: "bid_request.record_bid",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { tx, now, actor, associationId } = context;
    const request = await bidRequestOf(tx, this.name, input.bidRequestId);
    const candidate = await candidateOf(tx, this.name, input.bidRequestId, input.candidateId);
    const today = localDate(now, await timeZoneOf(tx, associationId));
    const fields = bidFields(this.name, input, today);
    const marks = await scopeLineMarks(tx, this.name, input.bidRequestId, input.scopeLines);

    const earlier = await tx
      .selectFrom("bidVersion")
      .select(["version", "receivedOn", "fileId"])
      .where("candidateId", "=", candidate.id)
      .orderBy("version")
      .execute();
    const previous = earlier.at(-1);
    if (request.state !== "open" && !previous) {
      throw new CommandRefused(
        this.name,
        request.state === "bidding_closed"
          ? `Bidding is closed, so no new Bid can be added. Reopen bidding, with a reason, to record ${candidate.businessName}'s Bid.`
          : notOpenProblem(request.state),
      );
    }
    const afterClose = request.state !== "open";
    const version = (previous?.version ?? 0) + 1;
    const reason = previous
      ? requiredText(this.name, `The reason for version ${version} of ${candidate.businessName}'s Bid`, input.reason ?? "")
      : null;

    let file: { id: string; kept: StoredFile | null };
    if (optionalText(input.uploadId)) {
      file = await keepFile(this.name, context, input.uploadId!, `${candidate.businessName}'s Bid`);
    } else if (previous) {
      file = { id: previous.fileId, kept: null };
    } else {
      throw new CommandRefused(this.name, `Attach the original file of ${candidate.businessName}'s Bid.`);
    }

    const bidVersionId = randomUUID();
    await tx
      .insertInto("bidVersion")
      .values({
        id: bidVersionId,
        associationId,
        bidRequestId: input.bidRequestId,
        candidateId: candidate.id,
        version,
        reason,
        recordedAt: now,
        enteredByKind: actor.kind,
        enteredById: actor.id,
        enteredByName: actor.name,
        fileId: file.id,
        ...fields,
      })
      .execute();
    await tx
      .insertInto("bidScopeLineMark")
      .values(marks.map((mark) => ({ associationId, bidRequestId: input.bidRequestId, bidVersionId, ...mark })))
      .execute();
    // Bid received comes only from recording a Bid (D-043), and a declined reason
    // goes with declined (D-242). Outcomes are fixed at close, so a correction
    // after close never puts a Candidate on the Bid List.
    const outcomeChanges = !afterClose && candidate.outcome !== "bid_received";
    if (outcomeChanges) {
      await tx
        .updateTable("candidate")
        .set({ outcome: "bid_received", declinedReason: null })
        .where("id", "=", candidate.id)
        .execute();
    }
    const bidList = afterClose
      ? await prepareBidListVersion(tx, {
          associationId,
          bidRequestId: input.bidRequestId,
          now,
          closedOn: (await currentCloseDate(tx, input.bidRequestId))!,
          cause: "bid_corrected",
          bidVersionId,
        })
      : null;

    const duplicateOf = possibleDuplicates([...earlier, { version, receivedOn: fields.receivedOn }]).get(version);
    return {
      output: { bidVersionId, version, fileId: file.id },
      audit: {
        bidRequestId: input.bidRequestId,
        candidateId: candidate.id,
        businessName: candidate.businessName,
        bidVersionId,
        version,
        reason,
        file: file.kept
          ? { fileId: file.id, contentType: file.kept.contentType, sizeBytes: file.kept.sizeBytes, sha256: file.kept.sha256 }
          : { fileId: file.id, keptFromVersion: previous!.version },
        ...fields,
        annualEquivalentCents: annualEquivalentCents(fields.amountCents, fields.priceBasis),
        // As they stood when it was recorded; both are worked out again when read.
        late: isLate(fields.receivedOn, request.bidDueOn),
        possibleDuplicateOf: duplicateOf ?? null,
        scopeLines: marks,
        ...(outcomeChanges && { outcome: { from: candidate.outcome, to: "bid_received" } }),
        ...(afterClose && { afterClose: { state: request.state, bidList } }),
      },
    };
  },
});

/**
 * The form's structured and free-text fields, checked. Pure, so the Staff Console
 * checks a Bid from a Referral by the same rules (D-108).
 */
export function bidFields(command: string, input: BidForm, today: string) {
  const receivedOn = date(command, "The date received", input.receivedOn, true)!;
  if (receivedOn > today) throw new CommandRefused(command, "The date received can't be after today.");
  const channel = choice(command, input.channel, CHANNELS, "Say how the Bid arrived: e-mail, paper or other.");
  const priceBasis = choice(
    command,
    input.priceBasis,
    BASES,
    "Choose the price basis: per year, per month, one-time or unit rates only.",
  );

  const amountCents = input.amountCents;
  if (amountCents === null) {
    if (priceBasis !== "unit_rates") {
      throw new CommandRefused(command, "Enter the amount. Only a Bid of unit rates alone may leave it empty.");
    }
  } else if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    throw new CommandRefused(command, "The amount must be more than $0.");
  }

  const termMonths = input.termMonths ?? null;
  if (termMonths !== null && (!Number.isInteger(termMonths) || termMonths < 1 || termMonths > 600)) {
    throw new CommandRefused(command, "The term must be a whole number of months, such as 12.");
  }

  const generalLiability = choice(
    command,
    input.generalLiability,
    LIABILITY,
    "Say whether a general liability certificate is on file.",
  );
  const generalLiabilityExpiresOn = date(command, "The general liability expiry", input.generalLiabilityExpiresOn, false);
  if (generalLiabilityExpiresOn && generalLiability !== "on_file") {
    throw new CommandRefused(command, "A general liability expiry goes with a certificate on file.");
  }
  const workersComp = choice(
    command,
    input.workersComp,
    WORKERS_COMP,
    "Say whether workers' compensation cover, or an exemption, is on file.",
  );
  const workersCompExpiresOn = date(command, "The workers' compensation expiry", input.workersCompExpiresOn, false);
  if (workersCompExpiresOn && workersComp === "not_provided") {
    throw new CommandRefused(command, "A workers' compensation expiry goes with cover or an exemption on file.");
  }

  return {
    receivedOn,
    channel,
    amountCents,
    priceBasis,
    termMonths,
    startOn: date(command, "The start date offered", input.startOn, false),
    thirtyDayCancellation: choice(
      command,
      input.thirtyDayCancellation,
      STATEMENTS,
      "Say whether the Board may cancel on 30 days' notice: yes, no or not stated.",
    ),
    generalLiability,
    generalLiabilityExpiresOn,
    workersComp,
    workersCompExpiresOn,
    priceTerms: optionalText(input.priceTerms),
    beyondScope: optionalText(input.beyondScope),
    otherExclusions: optionalText(input.otherExclusions),
    licencesStated: optionalText(input.licencesStated),
  };
}

/**
 * A mark for every current Scope Line, in order: as given, or not stated. A line
 * not on this Bid Request, or taken off it, is refused.
 */
async function scopeLineMarks(tx: Tx, command: string, bidRequestId: string, given: readonly ScopeLineMarkInput[]) {
  return markScopeLines(command, await currentLines(tx, bidRequestId), given);
}

/**
 * The same, given the current Scope Lines in order. Pure, so the Staff Console
 * marks a Bid from a Referral by the same rules (D-108).
 */
export function markScopeLines(
  command: string,
  lines: readonly { id: string; description: string }[],
  given: readonly ScopeLineMarkInput[],
): { scopeLineId: string; mark: ScopeLineMark; note: string | null }[] {
  const byLine = new Map<string, ScopeLineMarkInput>();
  for (const mark of given) {
    if (!lines.some((line) => line.id === mark.scopeLineId)) {
      throw new CommandRefused(command, "A Scope Line marked on this Bid is not on the Bid Request. Reload the page.");
    }
    byLine.set(mark.scopeLineId, mark);
  }
  return lines.map((line) => {
    const given = byLine.get(line.id);
    const mark = choice(
      command,
      given?.mark ?? "not_stated",
      MARKS,
      `Mark “${line.description}” included, excluded, extra cost or not stated.`,
    );
    const note = optionalText(given?.note);
    if (mark === "extra_cost" && !note) {
      throw new CommandRefused(command, `Give the extra cost for “${line.description}”, such as “$65 per hour”.`);
    }
    if (note && mark !== "included" && mark !== "extra_cost") {
      throw new CommandRefused(
        command,
        `“${line.description}” is marked ${mark === "excluded" ? "excluded" : "not stated"}, so it takes no note. ` +
          "A note goes with Included or Extra cost.",
      );
    }
    return { scopeLineId: line.id, mark, note };
  });
}

// ---------------------------------------------------------------------------
// Scope documents (D-042)
// ---------------------------------------------------------------------------

export const attachScopeDocument = defineCommand<
  { associationId: string; bidRequestId: string; uploadId: string; title: string },
  { documentId: string; fileId: string }
>({
  name: "bid_request.attach_scope_document",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { tx, now, associationId } = context;
    await openRequest(tx, this.name, input.bidRequestId);
    const title = requiredText(this.name, "The document's title", input.title);
    if (!optionalText(input.uploadId)) throw new CommandRefused(this.name, `Choose the file for ${title}.`);
    const { id: fileId, kept } = await keepFile(this.name, context, input.uploadId, title);
    const documentId = randomUUID();
    await tx
      .insertInto("bidRequestDocument")
      .values({ id: documentId, associationId, bidRequestId: input.bidRequestId, fileId, title, attachedAt: now })
      .execute();
    return {
      output: { documentId, fileId },
      audit: {
        bidRequestId: input.bidRequestId,
        documentId,
        title,
        fileId,
        contentType: kept.contentType,
        sizeBytes: kept.sizeBytes,
        sha256: kept.sha256,
      },
    };
  },
});

// ---------------------------------------------------------------------------

/** Keeps a PDF upload; a refusal names the file it was for. */
async function keepFile(command: string, { keepUpload }: CommandContext, uploadId: string, what: string) {
  try {
    const kept = await keepUpload({ uploadId, types: BID_FILE_TYPES, maxBytes: MAX_FILE_BYTES });
    return { id: kept.id, kept };
  } catch (error) {
    if (error instanceof FileRefused) throw new CommandRefused(command, `${what}: ${error.message}`);
    throw error;
  }
}

/** A Candidate on the Bid Request, whatever its state. */
async function candidateOf(tx: Tx, command: string, bidRequestId: string, candidateId: string) {
  const candidate = await tx
    .selectFrom("candidate")
    .select(["id", "businessName", "outcome"])
    .where("id", "=", candidateId)
    .where("bidRequestId", "=", bidRequestId)
    .executeTakeFirst();
  if (!candidate) throw new CommandRefused(command, "That Candidate is not on this Bid Request.");
  return candidate;
}

async function timeZoneOf(tx: Tx, associationId: string): Promise<string> {
  const { timeZone } = await tx
    .selectFrom("association")
    .select("timeZone")
    .where("id", "=", associationId)
    .executeTakeFirstOrThrow();
  return timeZone;
}

function date(command: string, label: string, value: string | null | undefined, required: boolean): string | null {
  const text = optionalText(value);
  if (!text) {
    if (required) throw new CommandRefused(command, `${label} is required.`);
    return null;
  }
  if (!isCalendarDate(text)) throw new CommandRefused(command, `${label} must be a date such as 2026-12-15.`);
  return text;
}

/** One of a field's choices; a form can send anything, so each is checked. */
function choice<T extends string>(command: string, value: string, choices: readonly T[], problem: string): T {
  if (!choices.includes(value as T)) throw new CommandRefused(command, problem);
  return value as T;
}
