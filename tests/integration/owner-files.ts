import { REDACTION_CHECKLIST } from "@/lib/association-documents";
import { addAssociationDocument, publishToOwnerArea } from "@/server/association-documents/commands";
import { addDays, localDate } from "@/server/clock/calendar";
import type { Clock } from "@/server/clock/clock";
import type { Actor, RunCommand } from "@/server/commands/command";
import { enterContract, publishContractDocument } from "@/server/contracts/commands";
import type { FileStore } from "@/server/files/file-store";
import { addAgendaItem, attachAgendaDocument, createNotice, publishAgendaDocument, publishNotice } from "@/server/notices/commands";
import { fictionalPdf } from "@/seed/pdf";
import { upload } from "./support";

/**
 * One of each kind of file the Owner Area serves, Published for one Association:
 * an Association document, a Contract's document and a meeting document. Each
 * carries the Association's own `label` in its title and its bytes, so a test
 * can tell whose file it was given, and that nothing of another's is shown.
 */

const DIRECTOR = "Avery Director";
const EASTERN = "America/New_York";

export interface PublishedOwnerFile {
  /** Its address on any Association's site: the id is the only part that names it. */
  path: string;
  /** What the Owner Area shows for it. */
  title: string;
  bytes: Uint8Array;
}

export interface PublishedOwnerFiles {
  document: PublishedOwnerFile & { documentVersionId: string };
  contract: PublishedOwnerFile & { publicationId: string };
  meetingDocument: PublishedOwnerFile & { documentVersionId: string };
}

export async function publishOwnerFiles(
  { run, files, clock }: { run: RunCommand; files: FileStore; clock: Clock },
  manager: Actor,
  associationId: string,
  label: string,
): Promise<PublishedOwnerFiles> {
  const day = (days: number) => localDate(addDays(clock.now(), days, EASTERN), EASTERN);
  const confirmed = { authorisingDirector: DIRECTOR, redactionConfirmed: REDACTION_CHECKLIST };
  const pdf = async (title: string) => {
    const bytes = fictionalPdf({ title, paragraphs: [`Kept by ${label}.`] });
    return { bytes, uploadId: await upload(files, associationId, bytes, "application/pdf") };
  };

  const documentTitle = `${label} Bylaws`;
  const documentPdf = await pdf(documentTitle);
  const { documentId: associationDocumentId, documentVersionId } = await run(addAssociationDocument, manager, {
    associationId,
    section: "bylaws",
    title: documentTitle,
    documentDate: "2004-03-15",
    postedCopy: { uploadId: documentPdf.uploadId, fileName: "bylaws.pdf" },
  });
  await run(publishToOwnerArea, manager, {
    associationId,
    record: { type: "association_document", documentId: associationDocumentId },
    ...confirmed,
  });

  const party = `${label} Grounds LLC`;
  const contractPdf = await pdf(`${party} agreement`);
  const { contractId } = await run(enterContract, manager, {
    associationId,
    party,
    subject: "Common-area landscape maintenance",
    signedOn: day(0),
    startsOn: day(0),
    endsOn: day(364),
    firstYearValueCents: 58_800_00,
    thirtyDayCancellation: true,
    signedFile: { uploadId: contractPdf.uploadId, fileName: "signed.pdf" },
  });
  const { publicationId } = await run(publishContractDocument, manager, { associationId, contractId, redactedCopy: null, ...confirmed });

  // Two weeks out, so the Notice and its document are posted in good time.
  const { noticeId } = await run(createNotice, manager, {
    associationId,
    meetingType: "board_meeting",
    details: { meetingDate: day(14), startTime: "18:30", place: "Clubhouse", authorisingDirector: DIRECTOR },
  });
  const { agendaItemId } = await run(addAgendaItem, manager, { associationId, noticeId, title: "Pool resurfacing" });
  const meetingTitle = `${label} pool proposal`;
  const meetingPdf = await pdf(meetingTitle);
  const { documentId } = await run(attachAgendaDocument, manager, {
    associationId,
    noticeId,
    agendaItemId,
    uploadId: meetingPdf.uploadId,
    title: meetingTitle,
    posted: true,
    inBoardPacket: true,
  });
  await run(publishNotice, manager, { associationId, noticeId });
  const meeting = await run(publishAgendaDocument, manager, { associationId, noticeId, agendaItemId, documentId, ...confirmed });

  return {
    document: { documentVersionId, path: `/owner-area/documents/${documentVersionId}`, title: documentTitle, bytes: documentPdf.bytes },
    contract: { publicationId, path: `/owner-area/contracts/${publicationId}`, title: party, bytes: contractPdf.bytes },
    meetingDocument: {
      documentVersionId: meeting.documentVersionId,
      path: `/owner-area/meetings/${meeting.documentVersionId}`,
      title: meetingTitle,
      bytes: meetingPdf.bytes,
    },
  };
}
