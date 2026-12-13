import { createHash } from "node:crypto";

import { PDFDocument } from "pdf-lib";

import { formatCalendarDate } from "@/lib/format";
import { meetingName, meetingWhen } from "@/lib/meetings";
import { wordsFor, type Words } from "@/lib/words";
import type { GoverningChapter } from "@/server/associations/governing-chapter";
import { PDF_PRODUCER } from "@/server/board-packets/commands";
import { localDate } from "@/server/clock/calendar";
import { CommandRefused, defineCommand, type Command, type CommandContext } from "@/server/commands/command";
import type { PdfRenderer } from "@/server/pdf/renderer";
import { nameKey } from "@/server/roster/roster-csv";
import { loadRoster, rosterContents } from "@/server/roster/store";
import { publishedVersions, withdrawals, type VersionRow } from "./content";
import { mailingList, printableNotice, type MailingListEntry, type PrintableDocument } from "./printable";

/**
 * The two exports a published Notice has for its duties outside the app
 * (D-079, D-129): the printable Notice, for posting in the community and for
 * mailing, and the mailing list from the Roster (D-061). Each is rendered when
 * asked for and handed to the Manager, and each is logged; neither writes
 * anything but its audit entry. The mailing list holds Roster data, so it is
 * never kept as a file or Published (D-092).
 */

export interface ExportedPdf {
  bytes: Uint8Array;
  fileName: string;
}

export function printNotice(renderer: PdfRenderer): Command<{ associationId: string; noticeId: string }, ExportedPdf> {
  return defineCommand({
    name: "notice.print",
    actors: ["manager"],
    associationId: (input) => input.associationId,
    readsOnly: true,
    async execute(context, { noticeId }) {
      const { versions, timeZone, associationName, words } = await publishedNotice(context, this.name, noticeId);
      const latest = versions.at(-1)!;
      const document = await printableNotice({
        associationName,
        words,
        timeZone,
        content: latest.content,
        version: latest.version,
        firstPublishedAt: versions[0]!.publishedAt,
        publishedAt: latest.publishedAt,
      });
      const { bytes, pageCount, sha256 } = await render(renderer, document);
      return {
        output: { bytes, fileName: `Notice ${latest.content.meetingDate} v${latest.version}.pdf` },
        audit: { noticeId, noticeVersion: latest.version, pageCount, sha256 },
      };
    },
  });
}

export function exportMailingList(
  renderer: PdfRenderer,
): Command<{ associationId: string; noticeId: string; includeEmails: boolean }, ExportedPdf> {
  return defineCommand({
    name: "notice.mailing_list",
    actors: ["manager"],
    associationId: (input) => input.associationId,
    readsOnly: true,
    async execute(context, { noticeId, includeEmails }) {
      const { versions, timeZone, associationName, words } = await publishedNotice(context, this.name, noticeId);
      const { content } = versions.at(-1)!;
      const entries = mailingListEntries(rosterContents(await loadRoster(context.tx, context.associationId)), includeEmails);
      const today = localDate(context.now, timeZone);
      const document = await mailingList({
        associationName,
        words,
        meeting: `${meetingName(content, words)}: ${meetingWhen(content)}`,
        preparedOn: formatCalendarDate(today),
        includeEmails,
        entries,
      });
      const { bytes, pageCount } = await render(renderer, document);
      return {
        output: {
          bytes,
          fileName: `Mailing list ${content.meetingDate}${includeEmails ? " with e-mails" : ""}.pdf`,
        },
        audit: {
          noticeId,
          includeEmails,
          owners: entries.length,
          emails: entries.filter((entry) => entry.noticeEmail !== null).length,
          pageCount,
        },
      };
    },
  });
}

/** One entry per owner holding a Parcel, by name, with the Parcels they hold. */
export function mailingListEntries(
  roster: ReturnType<typeof rosterContents>,
  includeEmails: boolean,
): MailingListEntry[] {
  const parcels = new Map<string, string[]>();
  for (const parcel of roster.parcels) {
    for (const owner of parcel.owners) parcels.set(nameKey(owner), [...(parcels.get(nameKey(owner)) ?? []), parcel.parcelId]);
  }
  return roster.owners
    .map((owner) => ({
      name: owner.name,
      mailingAddress: owner.mailingAddress,
      parcels: (parcels.get(nameKey(owner.name)) ?? []).sort((a, b) => a.localeCompare(b, "en", { numeric: true })),
      noticeEmail: includeEmails ? (owner.noticeEmail?.address ?? null) : null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "en"));
}

async function publishedNotice(
  { tx, associationId }: CommandContext,
  command: string,
  noticeId: string,
): Promise<{ versions: VersionRow[]; timeZone: string; associationName: string; words: Words }> {
  const versions = /^[0-9a-f-]{36}$/.test(noticeId)
    ? ((await publishedVersions(tx, associationId, noticeId)).get(noticeId) ?? [])
    : [];
  if (versions.length === 0) throw new CommandRefused(command, "There is no such published Notice.");
  if ((await withdrawals(tx, associationId, noticeId)).has(noticeId)) {
    throw new CommandRefused(command, "This Notice was withdrawn, so there is nothing to post or mail.");
  }
  const association = await tx
    .selectFrom("association")
    .select(["legalName", "timeZone", "governingChapter"])
    .where("id", "=", associationId)
    .executeTakeFirstOrThrow();
  return {
    versions,
    timeZone: association.timeZone,
    associationName: association.legalName,
    words: wordsFor(association.governingChapter as GoverningChapter),
  };
}

async function render(renderer: PdfRenderer, document: PrintableDocument) {
  const bytes = await renderer.render(document.html, {
    title: document.title,
    language: document.language,
    producer: PDF_PRODUCER,
  });
  const pageCount = (await PDFDocument.load(bytes, { updateMetadata: false })).getPageCount();
  return { bytes, pageCount, sha256: createHash("sha256").update(bytes).digest("hex") };
}
