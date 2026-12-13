import { mkdir, writeFile } from "node:fs/promises";

import { PDFDocument, PDFName, PDFString } from "pdf-lib";
import { beforeAll, describe, expect, it } from "vitest";

import { wordsFor } from "@/lib/words";
import { checkPdfAccessibility } from "@/server/files/pdf-accessibility";
import type { AgendaEntry, NoticeContent } from "@/server/notices/content";
import { mailingList, printableNotice, type PrintableDocument } from "@/server/notices/printable";
import { chromiumRenderer } from "@/server/pdf/renderer";
import { flattenOutline } from "@/server/pdf/supplied-pdfs";
import { checkPdfUa1 } from "../support/verapdf";

/**
 * Ticket 28's PDFs in real Chromium (D-129, D-160): the printable Notice and the
 * mailing list print to tagged PDFs with a title, a language and bookmarks, and
 * pass veraPDF's PDF/UA-1 check. Needs Playwright's Chromium and Docker, as CI
 * has.
 */

const OUT = "test-results/pdf";

const item = (position: number, title: string, extra: Partial<AgendaEntry> = {}): AgendaEntry => ({
  id: `00000000-0000-4000-8000-00000000000${position}`,
  position,
  title,
  description: null,
  kind: "business",
  closedSessionSubject: null,
  assessment: null,
  assessmentNature: null,
  parcelUseRuleChange: false,
  petitionReceivedOn: null,
  proposedBudget: false,
  conflictDisclosure: null,
  bidRequestId: null,
  ...extra,
});

const content: NoticeContent = {
  meetingType: "members_meeting",
  meetingKind: "special",
  meetingDate: "2026-12-14",
  startTime: "19:00",
  place: "Heron Reach Clubhouse, 4410 Egret Run",
  videoConference: false,
  meetingLink: null,
  conferencePhone: null,
  remoteJoining: "Join by video at the link e-mailed to owners.",
  otherInformation: "Owners may speak during owner comments.",
  relatedNoticeId: null,
  purposes: "To consider a special assessment for the seawall repair.",
  adjournedFromNoticeId: null,
  announcedBeforeAdjournment: false,
  agenda: [
    item(1, "Call to order and certification of a quorum"),
    item(2, "Seawall repair special assessment", {
      description: "The engineer's report and the three bids received.",
      assessment: "special",
      assessmentNature: "A one-time assessment of $1,200 per parcel for the seawall repair.",
    }),
    item(3, "Adjournment"),
  ],
};

const renderer = chromiumRenderer();
let notice: PrintableDocument;
let list: PrintableDocument;
let noticePdf: Uint8Array;
let listPdf: Uint8Array;

beforeAll(async () => {
  notice = await printableNotice({
    associationName: "Heron Reach Homeowners' Association, Inc.",
    words: wordsFor("720"),
    timeZone: "America/New_York",
    content,
    version: 2,
    firstPublishedAt: new Date("2026-11-20T15:00:00Z"),
    publishedAt: new Date("2026-11-22T15:00:00Z"),
  });
  list = await mailingList({
    associationName: "Heron Reach Homeowners' Association, Inc.",
    words: wordsFor("720"),
    meeting: "Special Members' Meeting: Monday, December 14, 2026, 7:00 PM",
    preparedOn: "November 23, 2026",
    includeEmails: true,
    entries: Array.from({ length: 60 }, (_, index) => ({
      name: `Owner ${String(index + 1).padStart(2, "0")}`,
      mailingAddress: `${index + 1} Egret Run\nFort Myers, FL 33908`,
      parcels: [`HR-${index + 1}`],
      noticeEmail: index % 3 === 0 ? `owner${index + 1}@example.com` : null,
    })),
  });
  const identity = (document: PrintableDocument) => ({ title: document.title, language: document.language, producer: "Mercurius HOA" });
  noticePdf = await renderer.render(notice.html, identity(notice));
  listPdf = await renderer.render(list.html, identity(list));
  await mkdir(OUT, { recursive: true });
  await writeFile(`${OUT}/printable-notice.pdf`, noticePdf);
  await writeFile(`${OUT}/mailing-list.pdf`, listPdf);
}, 120_000);

describe("the printable Notice", () => {
  it("is a tagged PDF with its title, language and bookmarks", async () => {
    expect(checkPdfAccessibility(noticePdf)).toEqual({ hasTextLayer: true, tagged: true });
    const document = await PDFDocument.load(noticePdf);
    expect(document.getTitle()).toBe("Notice of Special Members' Meeting: Monday, December 14, 2026, 7:00 PM");
    expect(document.catalog.lookup(PDFName.of("Lang"), PDFString).decodeText()).toBe("en-US");
    expect(flattenOutline(document).map((entry) => entry.title)).toEqual(
      expect.arrayContaining(["Notice of Special Members' Meeting", "Purposes of the special meeting", "Agenda", "Other information"]),
    );
  });

  it("prints the assessment statement and the correction", () => {
    expect(notice.html).toContain("A special assessment will be considered.");
    expect(notice.html).toContain("corrected November 22, 2026");
  });

  it("passes veraPDF's PDF/UA-1 check", async () => {
    const result = await checkPdfUa1(`${OUT}/printable-notice.pdf`);
    expect(result.failures).toEqual([]);
    expect(result.compliant).toBe(true);
  }, 180_000);
});

describe("the mailing list", () => {
  it("is a tagged PDF over several pages", async () => {
    expect(checkPdfAccessibility(listPdf)).toEqual({ hasTextLayer: true, tagged: true });
    const document = await PDFDocument.load(listPdf);
    expect(document.getTitle()).toBe(list.title);
    expect(document.getPageCount()).toBeGreaterThan(1);
  });

  it("passes veraPDF's PDF/UA-1 check", async () => {
    const result = await checkPdfUa1(`${OUT}/mailing-list.pdf`);
    expect(result.failures).toEqual([]);
    expect(result.compliant).toBe(true);
  }, 180_000);
});
