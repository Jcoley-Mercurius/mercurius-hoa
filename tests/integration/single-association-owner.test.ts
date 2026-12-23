import { afterAll, describe, expect, it } from "vitest";

import { createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { createFileStore } from "@/server/files/file-store";
import { ownerDocumentFile } from "@/server/owner-area/association-documents";
import { ownerContractFile } from "@/server/owner-area/contracts";
import { ownerMeetingDocumentFile } from "@/server/owner-area/meeting-documents";
import { ownerAreaVisitor, signInToOwnerArea } from "@/server/owner-area/sign-in";
import { publishOwnerFiles, type PublishedOwnerFiles } from "./owner-files";
import { browser, keep, launchedAssociation, signedInOwner } from "./owner-support";
import { PASSWORD } from "./support";

/**
 * HOA-LAUNCH-003B: a Parcel Owner with access to one Association only is refused
 * another's Owner Area (D-018, D-060, D-119, D-120). The launch's hosted check
 * (#75, stage 15) used the demo Owner, whose login has access in every demo
 * (D-150), so it couldn't show this. The addresses themselves are covered in
 * tests/e2e/single-association-owner.spec.ts.
 */

const database = createDatabase();
const files = createFileStore();

afterAll(() => database.close());

async function associationWithFiles(label: string) {
  const setup = await launchedAssociation(database);
  const run = createCommandRunner({ database, clock: setup.clock, mailer: setup.services.mailer, files });
  const published = await publishOwnerFiles({ run, files, clock: setup.clock }, setup.manager, setup.associationId, label);
  return { setup, published };
}

/** Each of one Association's files, asked for as another Association's. */
async function readAs(associationId: string, { document, contract, meetingDocument }: PublishedOwnerFiles, now: Date) {
  return [
    await ownerDocumentFile(database, files, associationId, document.documentVersionId, now),
    await ownerContractFile(database, files, associationId, contract.publicationId, now),
    await ownerMeetingDocumentFile(database, files, associationId, meetingDocument.documentVersionId, now),
  ];
}

describe("an Owner with access to one Association only", { timeout: 60_000 }, () => {
  it("is refused at another Association, at sign-in and with a session already open", async () => {
    const a = await launchedAssociation(database);
    const b = await launchedAssociation(database);
    const owner = await signedInOwner(database, a, { ownerId: a.ownerId("Ada Lovelace") });

    // Both Rosters name an Ada Lovelace: access follows the grant, never the name.
    expect(b.ownerId("Ada Lovelace")).toBeTruthy();
    expect((await ownerAreaVisitor(a.services, a.associationId, owner.request.headers)).kind).toBe("owner");

    const atB = browser();
    const refused = await signInToOwnerArea(b.services, atB, b.associationId, { email: owner.email, password: PASSWORD });
    expect(refused).toEqual({ kind: "no-access", suspended: false });
    expect(await ownerAreaVisitor(b.services, b.associationId, keep(atB, refused).headers)).toEqual({ kind: "signed-out" });

    // The session from A, presented at B.
    expect(await ownerAreaVisitor(b.services, b.associationId, owner.request.headers)).toMatchObject({
      kind: "no-access",
      suspended: false,
    });
    // Neither refusal costs the owner their own Association.
    expect((await ownerAreaVisitor(a.services, a.associationId, owner.request.headers)).kind).toBe("owner");
  });

  it("can't read one Association's files as another's, whichever kind", async () => {
    const a = await associationWithFiles("Alder");
    const b = await associationWithFiles("Birch");

    for (const [own, other] of [[a, b], [b, a]] as const) {
      const now = own.setup.clock.now();
      const read = await readAs(own.setup.associationId, own.published, now);
      const { document, contract, meetingDocument } = own.published;
      // Its own files are there to be read, so the refusals below mean something.
      [document, contract, meetingDocument].forEach((file, index) => {
        expect(Buffer.from(read[index]!.bytes).equals(Buffer.from(file.bytes))).toBe(true);
      });
      expect(await readAs(own.setup.associationId, other.published, now)).toEqual([null, null, null]);
    }
  });
});
