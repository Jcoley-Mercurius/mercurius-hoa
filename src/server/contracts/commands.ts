import { randomUUID } from "node:crypto";

import { renewalWarning } from "@/lib/contracts";
import { associationWords } from "@/server/associations/words";
import { publishConditions, type DocumentUpload } from "@/server/association-documents/commands";
import { CommandRefused, defineCommand, type AuditDetail, type CommandContext } from "@/server/commands/command";
import { isCalendarDate, optionalText, requiredText } from "@/server/commands/fields";
import type { Tx } from "@/server/db/database";
import type { ContractChange, Json } from "@/server/db/schema.generated";
import { FileRefused, type StoredFile } from "@/server/files/file-store";
import { MAX_FILE_BYTES } from "@/server/files/file-types";
import { checkPdfAccessibility, type PdfAccessibility } from "@/server/files/pdf-accessibility";

/**
 * Contracts (D-047, D-048, D-049, D-086, D-088, D-096, D-099, D-143).
 *
 * - The Manager enters a Contract with any counterparty, a Vendor, the
 *   Management Firm or a landlord, whether or not it came from a Bid Request,
 *   one at a time (D-099). It records the party, subject, signed, start and
 *   optional end dates, the optional first-year value, whether the Board may
 *   cancel on 30 days' notice, the j and k flags (D-096) and the signed file, a
 *   PDF. The signed file is checked for a text layer and tags (D-159), since it
 *   may be posted as it is.
 * - Every change is a new version; nothing is changed or deleted (D-122).
 *   Correcting its details keeps its signed file. A renewal without re-bidding
 *   records the new end date, value, the typed authorising director (D-010) and
 *   the renewal's signed file on the same Contract (D-049). Without a 30-day
 *   cancellation right it records a warning that competitive Bids may be needed
 *   (§ 720.3055(2)(a)2), and goes ahead. A condominium's renewal always records
 *   one, since § 718.3026 has no renewal exemption (D-284).
 * - The Contract's document is Published only when the Manager chooses, after
 *   the (5)(g) confirmation (D-047, D-088), with the signed file as the posted
 *   copy or a redacted copy in its place. A flagged Contract's document must be
 *   Published (D-096): the section checklist shows the gap, and nothing here
 *   refuses anything because of it.
 * - Re-bidding a Contract is in bid-requests/commands.ts; a Contract signed
 *   after a Selection is attached in bid-requests/selection.ts.
 */

/** What a Contract says (D-047, D-086, D-096). */
export interface ContractDetails {
  /** The other party: a Vendor, the Management Firm, a landlord. */
  party: string;
  /** What it is for. */
  subject: string;
  /** YYYY-MM-DD. */
  signedOn: string;
  /** YYYY-MM-DD. */
  startsOn: string;
  /** YYYY-MM-DD, or none for no fixed end date. */
  endsOn?: string | null;
  /** Whole cents, optional when there is no Bid Request (D-099). Never shown to owners. */
  firstYearValueCents?: number | null;
  /** Whether the Board may cancel on 30 days' notice. */
  thirtyDayCancellation: boolean;
  /** "Director or officer interest (j)". */
  directorOfficerInterest?: boolean;
  /** "Conflict of interest (k)". */
  conflictOfInterest?: boolean;
}

/** A Contract's details, checked. */
type CheckedDetails = Required<{ [Field in keyof ContractDetails]: Exclude<ContractDetails[Field], undefined> }>;

export const enterContract = defineCommand<
  { associationId: string; signedFile: DocumentUpload } & ContractDetails,
  { contractId: string }
>({
  name: "contract.enter",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { contractId, details, signedFile } = await createContract(this.name, context, input);
    return { output: { contractId }, audit: { contractId, ...details, signedFile } };
  },
});

/**
 * Creates a Contract as entered: its details checked, its signed file kept and
 * checked (D-159), and its first version. A Contract signed after a Selection
 * names that Selection (D-047); attaching it is in bid-requests/selection.ts.
 */
export async function createContract(
  command: string,
  context: CommandContext,
  input: { signedFile: DocumentUpload } & ContractDetails,
  selectionId: string | null = null,
) {
  const details = contractDetails(command, input);
  const signed = await keepSignedFile(command, context, input.signedFile);

  const contractId = randomUUID();
  await context.tx
    .insertInto("contract")
    .values({ id: contractId, associationId: context.associationId, createdAt: context.now, selectionId })
    .execute();
  await insertVersion(context, contractId, 1, "entered", details, signed);
  return { contractId, details, signedFile: fileAudit(signed.file) };
}

/** Corrects a Contract's details, including its j and k flags. Its signed file stays. */
export const correctContract = defineCommand<
  { associationId: string; contractId: string; changes: Partial<ContractDetails> },
  void
>({
  name: "contract.correct",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, { contractId, changes }) {
    const current = await currentVersion(context.tx, this.name, contractId);
    const next = contractDetails(this.name, { ...detailsOf(current), ...changes });
    if (next.firstYearValueCents === null && (await firstTermFromSelection(context.tx, contractId))) {
      // Required on a Contract from a Bid Request (D-173); a Referral Fee is worked out from it (D-113).
      throw new CommandRefused(this.name, "The first-year value is required for a Contract from a Bid Request.");
    }

    const changed: Record<string, Json> = {};
    for (const [field, value] of Object.entries(next) as [keyof CheckedDetails, Json][]) {
      const before = detailsOf(current)[field];
      if (before !== value) changed[field] = { from: before, to: value };
    }
    if (Object.keys(changed).length === 0) throw new CommandRefused(this.name, "Nothing would change.");

    await insertVersion(context, contractId, current.version + 1, "corrected", next, signedOf(current));
    return { output: undefined, audit: { contractId, version: current.version + 1, changes: changed } };
  },
});

/** A renewal without re-bidding, recorded on the same Contract (D-049). */
export interface Renewal {
  /** The new end date, YYYY-MM-DD: after the current one. */
  endsOn: string;
  /** The day the renewal was signed, YYYY-MM-DD. */
  signedOn: string;
  /** The renewal's first-year value, in whole cents; optional, as at entry. */
  firstYearValueCents?: number | null;
  /** Whether the renewed Contract lets the Board cancel on 30 days' notice. */
  thirtyDayCancellation: boolean;
  /** Typed, not a director login (D-010). */
  authorisingDirector: string;
  /** The renewal's signed file: a PDF. */
  signedFile: DocumentUpload;
}

export const renewContract = defineCommand<
  { associationId: string; contractId: string } & Renewal,
  { version: number; warning: string | null }
>({
  name: "contract.renew",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const current = await currentVersion(context.tx, this.name, input.contractId);
    if (current.endsOn === null) {
      throw new CommandRefused(
        this.name,
        `${current.party}'s contract has no fixed end date, so there is no term to renew. Correct its details instead.`,
      );
    }
    const endsOn = calendarDate(this.name, "The new end date", input.endsOn, true)!;
    if (endsOn <= current.endsOn) {
      throw new CommandRefused(this.name, `The new end date must be after the current one, ${current.endsOn}.`);
    }
    const details = contractDetails(this.name, {
      ...detailsOf(current),
      endsOn,
      signedOn: input.signedOn,
      firstYearValueCents: input.firstYearValueCents ?? null,
      thirtyDayCancellation: input.thirtyDayCancellation,
    });
    if (details.signedOn < current.signedOn) {
      throw new CommandRefused(this.name, "The renewal can't be signed before the Contract it renews.");
    }
    const authorisingDirector = requiredText(this.name, "The authorising director", input.authorisingDirector);
    const { chapter } = await associationWords(context.tx, context.associationId);
    const warning = renewalWarning(chapter, details.thirtyDayCancellation);
    const signed = await keepSignedFile(this.name, context, input.signedFile);

    const version = current.version + 1;
    await insertVersion(context, input.contractId, version, "renewed", details, signed, { authorisingDirector, warning });
    return {
      output: { version, warning },
      audit: {
        contractId: input.contractId,
        version,
        endsOn: { from: current.endsOn, to: endsOn },
        signedOn: details.signedOn,
        firstYearValueCents: details.firstYearValueCents,
        thirtyDayCancellation: details.thirtyDayCancellation,
        authorisingDirector,
        warning: warning ?? undefined,
        signedFile: fileAudit(signed.file),
      },
    };
  },
});

/**
 * Publishes a Contract's document to the Owner Area, the Manager's choice
 * (D-047), after the (5)(g) confirmation (D-088). The posted copy is the current
 * signed file, or a redacted copy of it when one is given. Each signed file's
 * document is Published once; a renewal's new file is Published on its own.
 */
export const publishContractDocument = defineCommand<
  {
    associationId: string;
    contractId: string;
    /** A redacted copy, a PDF, posted in place of the signed file. */
    redactedCopy?: DocumentUpload | null;
    authorisingDirector: string;
    /** The (5)(g) checklist items the Manager ticked, in the words shown. */
    redactionConfirmed: readonly string[];
  },
  { publicationId: string }
>({
  name: "contract.publish",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute(context, input) {
    const { tx, now, actor, associationId } = context;
    const current = await currentVersion(tx, this.name, input.contractId);
    const already = await tx
      .selectFrom("contractPublication")
      .select("id")
      .where("contractId", "=", input.contractId)
      .where("signedFileId", "=", current.signedFileId)
      .executeTakeFirst();
    if (already) throw new CommandRefused(this.name, `${current.party}'s contract document is already published to the Owner Area.`);
    const { authorisingDirector, redactionConfirmed } = await publishConditions(this.name, tx, associationId, input);

    const posted = input.redactedCopy?.uploadId
      ? await keepSignedFile(this.name, context, input.redactedCopy, "The redacted copy")
      : signedOf(current);
    const publicationId = randomUUID();
    await tx
      .insertInto("contractPublication")
      .values({
        id: publicationId,
        associationId,
        contractId: input.contractId,
        signedFileId: current.signedFileId,
        postedFileId: posted.file.id,
        postedHasTextLayer: posted.accessibility.hasTextLayer,
        postedIsTagged: posted.accessibility.tagged,
        publishedAt: now,
        publisherId: actor.id,
        publisherName: actor.name,
        authorisingDirector,
        redactionConfirmed,
      })
      .execute();
    return {
      output: { publicationId },
      audit: {
        contractId: input.contractId,
        publicationId,
        party: current.party,
        subject: current.subject,
        signedFileId: current.signedFileId,
        postedCopy: posted.file.id === current.signedFileId ? "signed_file" : fileAudit(posted.file),
        postedHasTextLayer: posted.accessibility.hasTextLayer,
        postedIsTagged: posted.accessibility.tagged,
        authorisingDirector,
        redactionConfirmed,
      },
    };
  },
});

// ---------------------------------------------------------------------------
// Reading and writing versions
// ---------------------------------------------------------------------------

/** A Contract's latest version: the Contract as it stands. */
export async function currentVersion(tx: Tx, command: string, contractId: string) {
  const version = isId(contractId)
    ? await tx
        .selectFrom("contractVersion")
        .innerJoin("storedFile", "storedFile.id", "contractVersion.signedFileId")
        .selectAll("contractVersion")
        .select(["storedFile.contentType", "storedFile.sizeBytes", "storedFile.sha256", "storedFile.storedAt", "storedFile.fileName"])
        .where("contractVersion.contractId", "=", contractId)
        .orderBy("contractVersion.version", "desc")
        .limit(1)
        .executeTakeFirst()
    : undefined;
  if (!version) throw new CommandRefused(command, "There is no such Contract.");
  return version;
}

type CurrentVersion = Awaited<ReturnType<typeof currentVersion>>;

/**
 * Whether a Contract was signed after a Selection and is still in its first
 * term: its first-year value is then the one the Bid Request recorded, and a
 * Referral Fee follows it. A renewal's value is optional, as at entry (D-049).
 */
async function firstTermFromSelection(tx: Tx, contractId: string): Promise<boolean> {
  const contract = await tx
    .selectFrom("contract")
    .select(["selectionId"])
    .where("id", "=", contractId)
    .executeTakeFirst();
  if (!contract?.selectionId) return false;
  const renewal = await tx
    .selectFrom("contractVersion")
    .select("id")
    .where("contractId", "=", contractId)
    .where("change", "=", "renewed")
    .executeTakeFirst();
  return !renewal;
}

function detailsOf(version: CurrentVersion): CheckedDetails {
  return {
    party: version.party,
    subject: version.subject,
    signedOn: version.signedOn,
    startsOn: version.startsOn,
    endsOn: version.endsOn,
    firstYearValueCents: version.firstYearValueCents === null ? null : Number(version.firstYearValueCents),
    thirtyDayCancellation: version.thirtyDayCancellation,
    directorOfficerInterest: version.directorOfficerInterest,
    conflictOfInterest: version.conflictOfInterest,
  };
}

/** A signed file and its D-159 check, as kept with a version. */
interface Signed {
  file: StoredFile;
  accessibility: PdfAccessibility;
}

function signedOf(version: CurrentVersion): Signed {
  return {
    file: {
      id: version.signedFileId,
      associationId: version.associationId,
      contentType: version.contentType,
      sizeBytes: Number(version.sizeBytes),
      sha256: version.sha256,
      storedAt: new Date(version.storedAt),
      fileName: version.fileName,
    },
    accessibility: { hasTextLayer: version.signedHasTextLayer, tagged: version.signedIsTagged },
  };
}

function contractDetails(command: string, details: ContractDetails): CheckedDetails {
  const startsOn = calendarDate(command, "The start date", details.startsOn, true)!;
  const endsOn = calendarDate(command, "The end date", details.endsOn, false);
  if (endsOn !== null && endsOn < startsOn) throw new CommandRefused(command, "The end date can't be before the start date.");
  if (typeof details.thirtyDayCancellation !== "boolean") {
    throw new CommandRefused(command, "Answer “Can the Board cancel on 30 days' notice?”: yes or no.");
  }
  const value = details.firstYearValueCents ?? null;
  if (value !== null && (!Number.isSafeInteger(value) || value <= 0)) {
    throw new CommandRefused(command, "The first-year value must be an amount above $0, such as 58,800.");
  }
  return {
    party: requiredText(command, "The party", details.party),
    subject: requiredText(command, "The subject", details.subject),
    signedOn: calendarDate(command, "The signed date", details.signedOn, true)!,
    startsOn,
    endsOn,
    firstYearValueCents: value,
    thirtyDayCancellation: details.thirtyDayCancellation,
    directorOfficerInterest: details.directorOfficerInterest === true,
    conflictOfInterest: details.conflictOfInterest === true,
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

async function insertVersion(
  { tx, now, actor, associationId }: CommandContext,
  contractId: string,
  version: number,
  change: ContractChange,
  details: CheckedDetails,
  signed: Signed,
  renewal: { authorisingDirector: string; warning: string | null } | null = null,
) {
  await tx
    .insertInto("contractVersion")
    .values({
      id: randomUUID(),
      associationId,
      contractId,
      version,
      change,
      ...details,
      signedFileId: signed.file.id,
      signedHasTextLayer: signed.accessibility.hasTextLayer,
      signedIsTagged: signed.accessibility.tagged,
      authorisingDirector: renewal?.authorisingDirector ?? null,
      warning: renewal?.warning ?? null,
      recordedAt: now,
      recordedById: actor.id,
      recordedByName: actor.name,
    })
    .execute();
}

/** Keeps a signed file or a redacted copy: a PDF, checked for a text layer and tags (D-159). */
async function keepSignedFile(
  command: string,
  { keepUpload }: CommandContext,
  upload: DocumentUpload | null | undefined,
  what = "The signed contract",
): Promise<Signed> {
  if (!upload?.uploadId) throw new CommandRefused(command, `Choose ${what.replace(/^The /, "the ")}: a PDF.`);
  let accessibility: PdfAccessibility = { hasTextLayer: false, tagged: false };
  try {
    const file = await keepUpload({
      uploadId: upload.uploadId,
      fileName: upload.fileName,
      maxBytes: MAX_FILE_BYTES,
      types: ["pdf"],
      inspect: (bytes) => (accessibility = checkPdfAccessibility(bytes)),
    });
    return { file, accessibility };
  } catch (error) {
    if (error instanceof FileRefused) throw new CommandRefused(command, `${what}: ${error.message}`);
    throw error;
  }
}

function fileAudit(file: StoredFile): AuditDetail {
  return {
    fileId: file.id,
    fileName: file.fileName ?? undefined,
    contentType: file.contentType,
    sizeBytes: file.sizeBytes,
    sha256: file.sha256,
  };
}

function isId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
}
