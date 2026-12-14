import { afterAll, describe, expect, it } from "vitest";

import { REDACTION_CHECKLIST } from "@/lib/association-documents";
import { CONDOMINIUM_RENEWAL_WARNING, RENEWAL_WITHOUT_CANCELLATION_WARNING } from "@/lib/contracts";
import { confirmNoneAsOf } from "@/server/association-documents/commands";
import { listAssociationDocuments } from "@/server/association-documents/queries";
import { editAssociationRecord, launchSite } from "@/server/associations/commands";
import { listAuditEntries } from "@/server/associations/queries";
import { rebidContract } from "@/server/bid-requests/commands";
import { getBidRequest } from "@/server/bid-requests/queries";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused, createCommandRunner } from "@/server/commands/command";
import {
  correctContract,
  enterContract,
  publishContractDocument,
  renewContract,
  type ContractDetails,
} from "@/server/contracts/commands";
import { getContract, listContracts, rebidDraft } from "@/server/contracts/queries";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { MemoryTransport } from "@/server/mail/transport";
import { ownerAssociationDocuments } from "@/server/owner-area/association-documents";
import { ownerContractFile, ownerContracts } from "@/server/owner-area/contracts";
import { fictionalPdf } from "@/seed/pdf";
import { createTestAssociation, invitedManager, upload } from "./support";

/**
 * Ticket 22: Contracts, the executory-contracts list and re-bid (D-047, D-048,
 * D-049, D-086, D-088, D-096, D-099). The Manager enters a Contract with any
 * counterparty; owners see it from its start to its end date, never its value;
 * its document is Published only if the Manager chooses, after the (5)(g)
 * confirmation, except that a j- or k-flagged one must be, and is a gap until
 * it is; a renewal is recorded on the same Contract, warned about and never
 * refused without a 30-day cancellation right; and re-bid opens a linked Open
 * Bid Request with the scope copied and the Incumbent marked.
 */

const database = createDatabase();
// Thursday 3 December 2026, 10:00 am EST.
const NOW = new Date("2026-12-03T15:00:00Z");
const TODAY = "2026-12-03";
const clock = new FakeClock(NOW);
const mailer = new MemoryTransport();
const files = createFileStore();
const run = createCommandRunner({ database, clock, mailer, files });

afterAll(() => database.close());

const SIGNED = fictionalPdf({ title: "Landscape maintenance agreement", paragraphs: ["Gulfline maintains the common areas."] });
const SCAN = fictionalPdf({ title: "Scan", paragraphs: ["Scanned page."], text: false, tagged: false });

const GULFLINE: ContractDetails = {
  party: "Gulfline Grounds LLC",
  subject: "Common-area landscape maintenance",
  signedOn: "2025-12-31",
  startsOn: "2026-01-16",
  endsOn: "2027-01-15",
  firstYearValueCents: 58_800_00,
  thirtyDayCancellation: true,
};

async function association({ launch = true, governingChapter }: { launch?: boolean; governingChapter?: "720" | "718" } = {}) {
  clock.set(NOW);
  const { associationId } = await createTestAssociation(run, { governingChapter });
  const manager = await invitedManager({ run, mailer }, associationId, "Dana Whitfield");
  await run(editAssociationRecord, manager, { associationId, changes: { displayName: "Test Lakes", firmName: "Lakeside Management", firmPhone: "(239) 555-0199" } });
  if (launch) await run(launchSite, manager, { associationId, authorisingDirector: "Ruth Alvarez" });

  const signedFile = async (bytes = SIGNED) => ({
    uploadId: await upload(files, associationId, bytes, "application/pdf"),
    fileName: "signed.pdf",
  });
  const enter = async (details: Partial<ContractDetails> = {}, bytes = SIGNED) =>
    (await run(enterContract, manager, { associationId, ...GULFLINE, ...details, signedFile: await signedFile(bytes) })).contractId;
  const publish = (contractId: string, overrides: { redactionConfirmed?: readonly string[]; redacted?: Uint8Array } = {}) =>
    (async () =>
      run(publishContractDocument, manager, {
        associationId,
        contractId,
        authorisingDirector: "Ruth Alvarez",
        redactionConfirmed: overrides.redactionConfirmed ?? REDACTION_CHECKLIST,
        redactedCopy: overrides.redacted ? await signedFile(overrides.redacted) : null,
      }))();
  const owner = () => ownerContracts(database, associationId, clock.now());
  const contract = async (contractId: string) => (await getContract(database, associationId, contractId, clock.now()))!;
  return { associationId, manager, signedFile, enter, publish, owner, contract };
}

const refusal = (work: Promise<unknown>) =>
  work.then(
    () => {
      throw new Error("The command was not refused.");
    },
    (error: unknown) => {
      if (error instanceof CommandRefused) return error.message;
      throw error;
    },
  );

describe("entering a Contract (D-047, D-048, D-086, D-099)", { timeout: 30_000 }, () => {
  it("records any counterparty, with no Bid Request, an optional end date and value, and the signed file", async () => {
    const { associationId, enter, contract } = await association({ launch: false });
    const contractId = await enter({
      party: "Bayline Community Management",
      subject: "Management agreement",
      signedOn: "2023-11-02",
      startsOn: "2023-11-16",
      endsOn: null,
      firstYearValueCents: null,
      thirtyDayCancellation: false,
    });

    const { contract: entered, history } = await contract(contractId);
    expect(entered).toMatchObject({
      party: "Bayline Community Management",
      subject: "Management agreement",
      startsOn: "2023-11-16",
      endsOn: null,
      firstYearValueCents: null,
      thirtyDayCancellation: false,
      directorOfficerInterest: false,
      conflictOfInterest: false,
      standing: "current",
      publication: null,
      signedAccessibilityWarning: null,
    });
    expect(history.map((entry) => entry.change)).toEqual(["entered"]);

    const [audit] = (await listAuditEntries(database, associationId)).filter((e) => e.command === "contract.enter");
    expect(audit).toMatchObject({
      actor: { name: "Dana Whitfield" },
      detail: { contractId, party: "Bayline Community Management", endsOn: null, signedFile: { fileName: "signed.pdf" } },
    });
  });

  it("refuses an end before the start, a signed file that isn't a PDF, and a missing 30-day answer", async () => {
    const { associationId, manager, enter, signedFile } = await association();
    expect(await refusal(enter({ endsOn: "2026-01-01" }))).toBe("The end date can't be before the start date.");
    expect(
      await refusal(
        run(enterContract, manager, {
          associationId,
          ...GULFLINE,
          signedFile: { uploadId: await upload(files, associationId, new TextEncoder().encode("PK\u0003\u0004 docx")), fileName: "a.docx" },
        }),
      ),
    ).toMatch(/^The signed contract: /);
    expect(
      await refusal(
        run(enterContract, manager, {
          associationId,
          ...GULFLINE,
          thirtyDayCancellation: undefined as unknown as boolean,
          signedFile: await signedFile(),
        }),
      ),
    ).toBe("Answer “Can the Board cancel on 30 days' notice?”: yes or no.");
  });

  it("checks the signed file for a text layer and tags, as a warning only (D-159)", async () => {
    const { enter, contract } = await association();
    const contractId = await enter({}, SCAN);
    expect((await contract(contractId)).contract.signedAccessibilityWarning).toMatch(/text/);
  });

  it("corrects details as a new version, keeping the signed file, and refuses a correction that changes nothing", async () => {
    const { associationId, manager, enter, contract } = await association();
    const contractId = await enter();
    const before = (await contract(contractId)).contract.signedFileId;
    await run(correctContract, manager, { associationId, contractId, changes: { subject: "Landscape maintenance", directorOfficerInterest: true } });

    const { contract: corrected, history } = await contract(contractId);
    expect(corrected).toMatchObject({ subject: "Landscape maintenance", directorOfficerInterest: true, signedFileId: before, version: 2 });
    expect(history[0]).toMatchObject({ change: "corrected", changed: ["subject", "director or officer interest (j)"] });
    expect(await refusal(run(correctContract, manager, { associationId, contractId, changes: { subject: "Landscape maintenance" } }))).toBe(
      "Nothing would change.",
    );
  });
});

describe("the owners' executory-contracts list (D-047, D-086; L-4)", { timeout: 30_000 }, () => {
  it("never shows a value, and shows each Contract from its start to its end date, or with no fixed end", async () => {
    const { enter, owner } = await association();
    await enter();
    await enter({ party: "SecureLine Access", subject: "Gate access monitoring", endsOn: null, firstYearValueCents: 3_000_00 });
    await enter({ party: "Old Pools Inc.", subject: "Pool service", startsOn: "2025-01-01", endsOn: "2025-12-31" });
    await enter({ party: "Coastal Clear Pools", subject: "Pool and spa service", startsOn: "2027-01-01", endsOn: null });

    const shown = await owner();
    expect(shown.map((c) => [c.party, c.startsOn, c.endsOn, c.thirtyDayCancellation, c.document])).toEqual([
      ["Gulfline Grounds LLC", "2026-01-16", "2027-01-15", true, null],
      ["SecureLine Access", "2026-01-16", null, true, null],
    ]);
    // No value anywhere in what the Owner Area reads.
    const read = JSON.stringify(shown);
    expect(read).not.toMatch(/58800|5880000|300000|[Vv]alue/);

    // Gone the day after it ends.
    clock.set(new Date("2027-01-16T15:00:00Z"));
    expect((await owner()).map((c) => c.party)).toEqual(["Coastal Clear Pools", "SecureLine Access"]);
  });

  it("links the document only once Published, by the Manager's choice after the (5)(g) confirmation (D-047, D-088)", async () => {
    const { associationId, enter, publish, owner, contract } = await association();
    const contractId = await enter();
    expect((await owner())[0]!.document).toBeNull();

    expect(await refusal(publish(contractId, { redactionConfirmed: REDACTION_CHECKLIST.slice(1) }))).toBe(
      "Confirm every item on the (5)(g) checklist: the posted copy contains none of them, or they are redacted.",
    );
    const { publicationId } = await publish(contractId);
    const [shown] = await owner();
    expect(shown!.document).toMatchObject({ publicationId, postedOn: TODAY });

    const download = await ownerContractFile(database, files, associationId, publicationId, clock.now());
    expect(Buffer.from(download!.bytes).equals(Buffer.from(SIGNED))).toBe(true);
    expect((await contract(contractId)).contract.publication).toMatchObject({ redacted: false, authorisingDirector: "Ruth Alvarez" });
    expect(await refusal(publish(contractId))).toBe("Gulfline Grounds LLC's contract document is already published to the Owner Area.");

    // Not served once the Contract has left the list.
    clock.set(new Date("2027-01-16T15:00:00Z"));
    expect(await ownerContractFile(database, files, associationId, publicationId, clock.now())).toBeNull();
  });

  it("posts a redacted copy in place of the signed file, and refuses a Publish before launch", async () => {
    const before = await association({ launch: false });
    expect(await refusal(before.publish(await before.enter()))).toBe(
      "The Public Site hasn't launched yet, so nothing can be published.",
    );

    const { associationId, enter, publish, contract } = await association();
    const contractId = await enter();
    const redacted = fictionalPdf({ title: "Redacted", paragraphs: ["Redacted copy."] });
    const { publicationId } = await publish(contractId, { redacted });
    expect((await contract(contractId)).contract.publication).toMatchObject({ publicationId, redacted: true });
    const download = await ownerContractFile(database, files, associationId, publicationId, clock.now());
    expect(Buffer.from(download!.bytes).equals(Buffer.from(redacted))).toBe(true);
  });
});

describe("a Contract flagged j or k (D-094, D-096)", { timeout: 30_000 }, () => {
  it("shows as a gap until its document is Published, then is posted in that section for owners", async () => {
    const { associationId, manager, enter, publish } = await association();
    await run(confirmNoneAsOf, manager, { associationId, section: "director_officer_contracts" });
    const contractId = await enter({ party: "Keane Paving LLC", subject: "Driveway apron repairs", directorOfficerInterest: true });

    const statusOf = async (section: string) =>
      (await listAssociationDocuments(database, associationId, clock.now())).checklist.find((item) => item.section === section)!.status;
    expect(await statusOf("director_officer_contracts")).toEqual({
      kind: "missing",
      reason: "Keane Paving LLC's contract (Driveway apron repairs) is flagged here, and its document isn't published",
    });
    expect((await listContracts(database, associationId, clock.now())).contracts[0]).toMatchObject({ documentNeeded: true });
    expect(await refusal(run(confirmNoneAsOf, manager, { associationId, section: "director_officer_contracts" }))).toBe(
      "Keane Paving LLC's contract is flagged for Director and officer contracts and on the executory-contracts list, so it isn't empty.",
    );
    // k is untouched.
    expect((await statusOf("conflict_documents")).kind).toBe("missing");

    await publish(contractId);
    expect(await statusOf("director_officer_contracts")).toEqual({ kind: "posted" });
    const sections = await ownerAssociationDocuments(database, associationId, clock.now());
    const j = sections.find((section) => section.info.section === "director_officer_contracts")!;
    expect(j.contracts?.map((c) => [c.party, c.document !== null])).toEqual([["Keane Paving LLC", true]]);
    expect(j.none).toBeNull();
    const e = sections.find((section) => section.info.section === "contracts_and_bids")!;
    expect(e.contractCount).toBe(1);
  });
});

describe("renewal (D-049; § 720.3055(2)(a)2)", { timeout: 30_000 }, () => {
  it("is recorded on the same Contract, and one without 30-day cancellation succeeds with a recorded warning", async () => {
    const { associationId, manager, enter, signedFile, contract } = await association();
    const contractId = await enter();
    const result = await run(renewContract, manager, {
      associationId,
      contractId,
      endsOn: "2028-01-15",
      signedOn: "2026-11-20",
      firstYearValueCents: 61_200_00,
      thirtyDayCancellation: false,
      authorisingDirector: "Ruth Alvarez",
      signedFile: await signedFile(),
    });
    expect(result).toEqual({ version: 2, warning: RENEWAL_WITHOUT_CANCELLATION_WARNING });

    const { contract: renewed, history } = await contract(contractId);
    expect(renewed).toMatchObject({ endsOn: "2028-01-15", startsOn: "2026-01-16", firstYearValueCents: 61_200_00, thirtyDayCancellation: false });
    expect(history[0]).toMatchObject({ change: "renewed", authorisingDirector: "Ruth Alvarez", warning: RENEWAL_WITHOUT_CANCELLATION_WARNING });
    const [audit] = (await listAuditEntries(database, associationId)).filter((e) => e.command === "contract.renew");
    expect(audit?.detail).toMatchObject({ endsOn: { from: "2027-01-15", to: "2028-01-15" }, warning: RENEWAL_WITHOUT_CANCELLATION_WARNING });
    expect((await listContracts(database, associationId, clock.now())).contracts).toHaveLength(1);
  });

  it("records no warning with a 30-day cancellation right, and refuses an open-ended Contract or an earlier end", async () => {
    const { associationId, manager, enter, signedFile } = await association();
    const contractId = await enter();
    const renew = async (endsOn: string, id = contractId) =>
      run(renewContract, manager, {
        associationId,
        contractId: id,
        endsOn,
        signedOn: "2026-11-20",
        thirtyDayCancellation: true,
        authorisingDirector: "Ruth Alvarez",
        signedFile: await signedFile(),
      });
    expect(await refusal(renew("2027-01-15"))).toBe("The new end date must be after the current one, 2027-01-15.");
    expect((await renew("2028-01-15")).warning).toBeNull();
    const openEnded = await enter({ party: "SecureLine Access", subject: "Gate access monitoring", endsOn: null });
    expect(await refusal(renew("2028-01-15", openEnded))).toBe(
      "SecureLine Access's contract has no fixed end date, so there is no term to renew. Correct its details instead.",
    );
  });

  it("warns on every condominium renewal, 30-day cancellation right or not, since § 718.3026 exempts none (D-284)", async () => {
    const { associationId, manager, enter, signedFile, contract } = await association({ governingChapter: "718" });
    const contractId = await enter();
    const renew = async (endsOn: string, thirtyDayCancellation: boolean) =>
      run(renewContract, manager, {
        associationId,
        contractId,
        endsOn,
        signedOn: "2026-11-20",
        thirtyDayCancellation,
        authorisingDirector: "Ruth Alvarez",
        signedFile: await signedFile(),
      });
    expect(await renew("2028-01-15", true)).toEqual({ version: 2, warning: CONDOMINIUM_RENEWAL_WARNING });
    expect(await renew("2029-01-15", false)).toEqual({ version: 3, warning: CONDOMINIUM_RENEWAL_WARNING });
    expect(CONDOMINIUM_RENEWAL_WARNING).not.toContain("720");
    const { history } = await contract(contractId);
    expect(history.slice(0, 2).map((entry) => entry.warning)).toEqual([CONDOMINIUM_RENEWAL_WARNING, CONDOMINIUM_RENEWAL_WARNING]);
  });

  it("leaves the earlier document showing until the renewal's own document is Published", async () => {
    const { associationId, manager, enter, publish, signedFile, owner, contract } = await association();
    const contractId = await enter({ conflictOfInterest: true });
    const { publicationId } = await publish(contractId);
    await run(renewContract, manager, {
      associationId,
      contractId,
      endsOn: "2028-01-15",
      signedOn: "2026-11-20",
      thirtyDayCancellation: true,
      authorisingDirector: "Ruth Alvarez",
      signedFile: await signedFile(),
    });
    expect((await owner())[0]!.document?.publicationId).toBe(publicationId);
    // Flagged k: the renewal's document is a gap until it is Published.
    expect((await contract(contractId)).contract).toMatchObject({ publication: null, documentNeeded: true });
    const { publicationId: renewal } = await publish(contractId);
    expect((await owner())[0]!.document?.publicationId).toBe(renewal);
  });
});

describe("re-bid (D-049, D-051)", { timeout: 30_000 }, () => {
  it("creates a linked Open Bid Request with the scope copied and the Contract's party marked Incumbent", async () => {
    const { associationId, manager, enter, contract } = await association();
    const contractId = await enter();

    const draft = (await rebidDraft(database, associationId, contractId))!;
    expect(draft).toMatchObject({
      party: "Gulfline Grounds LLC",
      title: "Common-area landscape maintenance",
      scope: "Common-area landscape maintenance",
      incumbentContractEndsOn: "2027-01-15",
    });

    const { bidRequestId, incumbentCandidateId } = await run(rebidContract, manager, {
      associationId,
      contractId,
      title: `${draft.title}, 2027`,
      scope: draft.scope,
      scopeLines: ["Mowing, edging, blowing", "Annual mulch"],
      bidDueOn: "2026-12-20",
      desiredStartOn: "2027-01-16",
      incumbentContractEndsOn: draft.incumbentContractEndsOn,
      competitiveBidsRequired: "yes",
      incumbent: { contactName: "Terry Okafor", email: "Accounts@Gulflinegrounds.example.com" },
    });

    const request = (await getBidRequest(database, associationId, bidRequestId, clock.now()))!;
    expect(request).toMatchObject({
      state: "open",
      scope: "Common-area landscape maintenance",
      incumbentContractEndsOn: "2027-01-15",
      rebidOf: { contractId, party: "Gulfline Grounds LLC" },
    });
    expect(request.scopeLines.map((line) => line.description)).toEqual(["Mowing, edging, blowing", "Annual mulch"]);
    expect(request.candidates.map((c) => [c.id, c.businessName, c.source, c.contactName, c.email])).toEqual([
      [incumbentCandidateId, "Gulfline Grounds LLC", "incumbent", "Terry Okafor", "accounts@gulflinegrounds.example.com"],
    ]);
    expect((await contract(contractId)).rebids.map((r) => [r.bidRequestId, r.state])).toEqual([[bidRequestId, "open"]]);
    // The Contract itself is unchanged.
    expect((await contract(contractId)).contract.version).toBe(1);

    const [audit] = (await listAuditEntries(database, associationId)).filter((e) => e.command === "bid_request.rebid");
    expect(audit?.detail).toMatchObject({ bidRequestId, rebidOfContractId: contractId, incumbent: { source: "incumbent" } });
  });

  it("refuses a Contract that doesn't exist", async () => {
    const { associationId, manager } = await association();
    expect(
      await refusal(
        run(rebidContract, manager, {
          associationId,
          contractId: "00000000-0000-4000-8000-000000000000",
          title: "Re-bid",
          scope: "Work",
          scopeLines: ["Line"],
          bidDueOn: "2026-12-20",
          competitiveBidsRequired: "unsure",
        }),
      ),
    ).toBe("There is no such Contract.");
  });
});
