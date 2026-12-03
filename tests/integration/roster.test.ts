import { afterAll, describe, expect, it } from "vitest";

import { getAssociationRecord, listAuditEntries } from "@/server/associations/queries";
import { editAssociationRecord } from "@/server/associations/commands";
import { FakeClock } from "@/server/clock/clock";
import { CommandRefused, createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { MemoryTransport } from "@/server/mail/transport";
import {
  addOwnerToParcel,
  addParcel,
  addRepresentative,
  applyRosterUpload,
  editOwner,
  editParcel,
  removeOwnerFromParcel,
  removeParcel,
  removeRepresentative,
} from "@/server/roster/commands";
import { getRoster, getRosterOwner, getRosterParcel, previewRosterUpload } from "@/server/roster/queries";
import { ROSTER_TEMPLATE } from "@/server/roster/roster-csv";
import { STAFF, createTestAssociation, invitedManager } from "./support";

/**
 * Ticket 11: the Roster by CSV upload, diff and edits (D-056). The preview saves
 * nothing; a diff that removes anything needs the Manager's confirmation, naming
 * everyone who would be left with no access; edits are logged with an optional
 * reason; and no audit entry ever holds a Roster e-mail or telephone (D-061).
 */

const database = createDatabase();
// Monday 16 November 2026, 10:00 am EST.
const NOW = new Date("2026-11-16T15:00:00Z");
const clock = new FakeClock(NOW);
const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock, mailer });

afterAll(() => database.close());

const HEADER = ROSTER_TEMPLATE.trim();
const quote = (cell: string) => (/[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell);
function csv(...rows: string[][]): string {
  return [HEADER, ...rows.map((cells) => [...cells, ...Array(10 - cells.length).fill("")].map(quote).join(","))].join(
    "\n",
  );
}

const MARIA_EMAIL = "maria.mendez@example.com";
const GUS_PHONE = "(239) 555-0102";

/** Maria and Carlos jointly; Pat on two Parcels; Gus alone; Sandpiper through Daniel Price. */
const FIRST_UPLOAD = csv(
  ["A1", "1 Egret Run", "Maria Mendez", "1 Egret Run", "", "", MARIA_EMAIL, "2026-03-02", "Signed consent form"],
  ["A1", "1 Egret Run", "Carlos Mendez", "1 Egret Run"],
  ["A2", "2 Egret Run", "Pat Alvarez", "2 Egret Run"],
  ["B7", "7 Ibis Lane", "Pat Alvarez", "2 Egret Run"],
  ["B8", "8 Ibis Lane", "Gus Hale", "8 Ibis Lane", "", "", "", "", "", GUS_PHONE],
  ["C3", "3 Spoonbill Court", "Sandpiper Holdings LLC", "PO Box 9, Fort Myers, FL 33908", "Daniel Price", "Managing member"],
);

/** Carlos has died, Pat sold A2 to the Okafors, Gus's B8 is gone, and D1 is new. */
const SECOND_UPLOAD = csv(
  ["A1", "1 Egret Run", "Maria Mendez", "1 Egret Run"],
  ["A2", "2 Egret Run", "Ada Okafor", "2 Egret Run"],
  ["B7", "7 Ibis Lane", "Pat Alvarez", "2 Egret Run"],
  ["C3", "3 Spoonbill Court", "Sandpiper Holdings LLC", "PO Box 9, Fort Myers, FL 33908", "Daniel Price", "Managing member"],
  ["D1", "1 Wood Stork Way", "Ida Lin", "1 Wood Stork Way"],
);

async function association({ declaredParcelCount }: { declaredParcelCount?: number } = {}) {
  clock.set(NOW);
  const { associationId } = await createTestAssociation(run);
  const manager = await invitedManager({ run, mailer }, associationId, "Dana Whitfield");
  if (declaredParcelCount !== undefined) {
    await run(editAssociationRecord, manager, {
      associationId,
      changes: { timeZone: "America/New_York", declaredParcelCount },
    });
  }
  return { associationId, manager };
}

async function refusal(work: Promise<unknown>): Promise<string> {
  const error = await work.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(CommandRefused);
  return (error as CommandRefused).message;
}

async function ownerId(associationId: string, name: string): Promise<string> {
  const roster = await getRoster(database, associationId);
  return roster.owners.find((o) => o.name === name)!.id;
}

async function parcelRowId(associationId: string, parcelId: string): Promise<string> {
  const roster = await getRoster(database, associationId);
  return roster.parcels.find((p) => p.parcelId === parcelId)!.id;
}

describe("uploading the Roster", { timeout: 30_000 }, () => {
  it("previews without saving, then loads the first upload with no confirmation needed", async () => {
    const { associationId, manager } = await association({ declaredParcelCount: 5 });
    expect((await getAssociationRecord(database, associationId))?.rosterParcelCount).toBeNull();

    const preview = await previewRosterUpload(database, associationId, FIRST_UPLOAD, NOW);
    expect(preview.problems).toEqual([]);
    expect(preview.diff?.addedParcels.map((p) => p.parcelId)).toEqual(["A1", "A2", "B7", "B8", "C3"]);
    expect(preview.diff?.losingAccess).toEqual([]);
    // Previewing saved nothing.
    expect((await getRoster(database, associationId)).parcels).toEqual([]);
    expect((await listAuditEntries(database, associationId)).map((e) => e.command)).not.toContain("roster.apply_upload");

    await run(applyRosterUpload, manager, { associationId, csv: FIRST_UPLOAD });

    const roster = await getRoster(database, associationId);
    expect(roster.parcels.map((p) => [p.parcelId, p.propertyAddress, p.owners.map((o) => o.name)])).toEqual([
      ["A1", "1 Egret Run", ["Maria Mendez", "Carlos Mendez"]],
      ["A2", "2 Egret Run", ["Pat Alvarez"]],
      ["B7", "7 Ibis Lane", ["Pat Alvarez"]],
      ["B8", "8 Ibis Lane", ["Gus Hale"]],
      ["C3", "3 Spoonbill Court", ["Sandpiper Holdings LLC"]],
    ]);
    expect(roster.ownerCount).toBe(5);
    // Pat is one owner on two Parcels.
    const pat = await getRosterOwner(database, associationId, await ownerId(associationId, "Pat Alvarez"));
    expect(pat?.parcels.map((p) => p.parcelId)).toEqual(["A2", "B7"]);
    const sandpiper = await getRosterOwner(
      database,
      associationId,
      await ownerId(associationId, "Sandpiper Holdings LLC"),
    );
    expect(sandpiper?.representatives).toMatchObject([{ name: "Daniel Price", basis: "Managing member" }]);
    const maria = await getRosterOwner(database, associationId, await ownerId(associationId, "Maria Mendez"));
    expect(maria?.noticeEmail).toEqual({
      address: MARIA_EMAIL,
      consentedOn: "2026-03-02",
      consentSource: "Signed consent form",
    });

    // The parcel-count note from ticket 03 now reads the Roster (D-070).
    expect((await getAssociationRecord(database, associationId))?.rosterParcelCount).toBe(5);

    const entry = (await listAuditEntries(database, associationId)).find((e) => e.command === "roster.apply_upload");
    expect(entry?.actor.name).toBe("Dana Whitfield");
    expect(entry?.detail).toMatchObject({
      rows: 6,
      parcelsAdded: ["A1", "A2", "B7", "B8", "C3"],
      parcelsRemoved: [],
      losingAccess: [],
    });
  });

  it("refuses a file with problems, and one that changes nothing", async () => {
    const { associationId, manager } = await association();
    const broken = csv(["A1", "1 Egret Run", ""], ["A2", "2 Egret Run", "Lee Chen", "2 Egret Run", "", "", "lee@example.com"]);
    const preview = await previewRosterUpload(database, associationId, broken, NOW);
    expect(preview.diff).toBeNull();
    expect(preview.problems.map((p) => p.row)).toEqual([2, 3]);
    expect(await refusal(run(applyRosterUpload, manager, { associationId, csv: broken }))).toBe(
      "The file has 2 problems. Fix them and upload it again.",
    );

    await run(applyRosterUpload, manager, { associationId, csv: FIRST_UPLOAD });
    expect(await refusal(run(applyRosterUpload, manager, { associationId, csv: FIRST_UPLOAD }))).toBe(
      "The file matches the Roster: nothing would change.",
    );
  });

  it("needs confirmation, naming who loses access, before a diff with removals applies", async () => {
    const { associationId, manager } = await association();
    await run(applyRosterUpload, manager, { associationId, csv: FIRST_UPLOAD });

    const preview = await previewRosterUpload(database, associationId, SECOND_UPLOAD, NOW);
    expect(preview.diff?.removedParcels.map((p) => p.parcelId)).toEqual(["B8"]);
    expect(preview.diff?.changedParcels.map((c) => [c.parcelId, c.ownersAdded, c.ownersRemoved])).toEqual([
      ["A1", [], ["Carlos Mendez"]],
      ["A2", ["Ada Okafor"], ["Pat Alvarez"]],
    ]);
    // Pat keeps B7; Carlos and Gus hold nothing afterwards.
    expect(preview.diff?.losingAccess.map((h) => h.name)).toEqual(["Carlos Mendez", "Gus Hale"]);

    expect(await refusal(run(applyRosterUpload, manager, { associationId, csv: SECOND_UPLOAD }))).toBe(
      "This upload ends Owner Area access for Carlos Mendez and Gus Hale. Confirm the removals to apply it.",
    );
    // A confirmation of a different preview is stale.
    expect(
      await refusal(
        run(applyRosterUpload, manager, { associationId, csv: SECOND_UPLOAD, confirmed: { losingAccess: ["Gus Hale"] } }),
      ),
    ).toBe("The Roster has changed since this preview. Upload the file again to see what it would do now.");
    // Nothing was applied by the refusals.
    expect((await getRoster(database, associationId)).parcels.map((p) => p.parcelId)).toEqual([
      "A1",
      "A2",
      "B7",
      "B8",
      "C3",
    ]);

    clock.set(new Date("2026-11-17T15:00:00Z"));
    await run(applyRosterUpload, manager, {
      associationId,
      csv: SECOND_UPLOAD,
      confirmed: { losingAccess: ["Gus Hale", "Carlos Mendez"] },
      reason: "Annual roster check against the county records",
    });

    const roster = await getRoster(database, associationId);
    expect(roster.parcels.map((p) => [p.parcelId, p.owners.map((o) => o.name)])).toEqual([
      ["A1", ["Maria Mendez"]],
      ["A2", ["Ada Okafor"]],
      ["B7", ["Pat Alvarez"]],
      ["C3", ["Sandpiper Holdings LLC"]],
      ["D1", ["Ida Lin"]],
    ]);
    // Nothing is deleted: Carlos and Gus stay on record, holding nothing.
    expect(roster.owners.filter((o) => !o.holdsParcel).map((o) => o.name)).toEqual(["Carlos Mendez", "Gus Hale"]);
    // Maria's e-mail was blank in the file, and an upload never removes one (D-061).
    const maria = await getRosterOwner(database, associationId, await ownerId(associationId, "Maria Mendez"));
    expect(maria?.noticeEmail?.address).toBe(MARIA_EMAIL);

    const entry = (await listAuditEntries(database, associationId)).findLast((e) => e.command === "roster.apply_upload");
    expect(entry?.detail).toEqual({
      rows: 5,
      parcelsAdded: ["D1"],
      parcelsChanged: ["A1", "A2"],
      parcelsRemoved: ["B8"],
      ownersAdded: ["Ada Okafor", "Ida Lin"],
      ownersChanged: [],
      losingAccess: ["Carlos Mendez", "Gus Hale"],
      reason: "Annual roster check against the county records",
    });

    // B8 comes back in a later upload, with Gus as its owner again: the same records.
    await run(applyRosterUpload, manager, {
      associationId,
      csv: `${SECOND_UPLOAD}\nB8,8 Ibis Lane,Gus Hale,8 Ibis Lane,,,,,,`,
    });
    const gus = await getRosterOwner(database, associationId, await ownerId(associationId, "Gus Hale"));
    expect(gus?.parcels.map((p) => p.parcelId)).toEqual(["B8"]);
  });

  it("refuses anyone but a Manager of the Association", async () => {
    const { associationId } = await association();
    const other = await association();
    expect(await refusal(run(applyRosterUpload, STAFF, { associationId, csv: FIRST_UPLOAD }))).toBe(
      "Mercurius Staff may not run roster.apply_upload.",
    );
    expect(await refusal(run(applyRosterUpload, other.manager, { associationId, csv: FIRST_UPLOAD }))).toBe(
      "Dana Whitfield is not a Manager of this Association.",
    );
  });
});

describe("editing the Roster in the Workspace", { timeout: 30_000 }, () => {
  it("logs every edit with its reason, and asks for confirmation when someone would lose all access", async () => {
    const { associationId, manager } = await association();
    await run(applyRosterUpload, manager, { associationId, csv: FIRST_UPLOAD });
    const a1 = await parcelRowId(associationId, "A1");
    const b7 = await parcelRowId(associationId, "B7");
    const b8 = await parcelRowId(associationId, "B8");
    const carlos = await ownerId(associationId, "Carlos Mendez");
    const pat = await ownerId(associationId, "Pat Alvarez");

    await run(editParcel, manager, {
      associationId,
      parcelId: b8,
      changes: { propertyAddress: "8 Ibis Lane North" },
      reason: "Readdressed by the county",
    });

    // Carlos holds only A1: taking him off needs confirmation.
    expect(
      await refusal(run(removeOwnerFromParcel, manager, { associationId, parcelId: a1, ownerId: carlos, reason: "Died" })),
    ).toBe("This ends Owner Area access for Carlos Mendez. Confirm it to go ahead.");
    await run(removeOwnerFromParcel, manager, {
      associationId,
      parcelId: a1,
      ownerId: carlos,
      reason: "Died",
      confirmLossOfAccess: true,
    });
    expect((await getRosterParcel(database, associationId, a1))?.owners.map((o) => o.name)).toEqual(["Maria Mendez"]);

    // Pat also holds A2, so B7 goes without a confirmation.
    await run(removeParcel, manager, { associationId, parcelId: b7, reason: "Replatted into A2" });

    // A sale: a new owner on B8, then the seller off (Gus holds nothing else).
    const { ownerId: lee } = await run(addOwnerToParcel, manager, {
      associationId,
      parcelId: b8,
      owner: { name: "Lee Chen", mailingAddress: "8 Ibis Lane North" },
      reason: "Sale recorded 2026-11-10",
    });
    const gus = await ownerId(associationId, "Gus Hale");
    await run(removeOwnerFromParcel, manager, {
      associationId,
      parcelId: b8,
      ownerId: gus,
      reason: "Sale recorded 2026-11-10",
      confirmLossOfAccess: true,
    });
    // Pat buys a second Parcel: chosen from the Roster, not typed again.
    const { parcelId: d1 } = await run(addParcel, manager, {
      associationId,
      parcelIdentification: "D1",
      propertyAddress: "1 Wood Stork Way",
      owner: { ownerId: pat },
    });
    expect(
      await refusal(
        run(addOwnerToParcel, manager, {
          associationId,
          parcelId: d1,
          owner: { name: "pat  ALVAREZ", mailingAddress: "Anywhere" },
        }),
      ),
    ).toBe("Pat Alvarez is already on the Roster. Choose them from the list of owners.");

    const sandpiper = await ownerId(associationId, "Sandpiper Holdings LLC");
    const { representativeId: ana } = await run(addRepresentative, manager, {
      associationId,
      ownerId: sandpiper,
      name: "Ana Price",
      basis: "Managing member",
    });
    const daniel = (await getRosterOwner(database, associationId, sandpiper))!.representatives.find(
      (r) => r.name === "Daniel Price",
    )!;
    expect(daniel.losesAccessIfRemoved).toBe(true);
    expect(
      await refusal(run(removeRepresentative, manager, { associationId, ownerId: sandpiper, representativeId: daniel.id })),
    ).toBe("This ends Owner Area access for Daniel Price (for Sandpiper Holdings LLC). Confirm it to go ahead.");
    await run(removeRepresentative, manager, {
      associationId,
      ownerId: sandpiper,
      representativeId: daniel.id,
      confirmLossOfAccess: true,
      reason: "Left the LLC",
    });
    expect((await getRosterOwner(database, associationId, sandpiper))?.representatives.map((r) => r.id)).toEqual([ana]);

    const roster = await getRoster(database, associationId);
    expect(roster.parcels.map((p) => [p.parcelId, p.propertyAddress, p.owners.map((o) => o.name)])).toEqual([
      ["A1", "1 Egret Run", ["Maria Mendez"]],
      ["A2", "2 Egret Run", ["Pat Alvarez"]],
      ["B8", "8 Ibis Lane North", ["Lee Chen"]],
      ["C3", "3 Spoonbill Court", ["Sandpiper Holdings LLC"]],
      ["D1", "1 Wood Stork Way", ["Pat Alvarez"]],
    ]);
    expect(roster.owners.find((o) => o.id === lee)?.holdsParcel).toBe(true);

    const entries = (await listAuditEntries(database, associationId)).filter(
      (e) => e.command.startsWith("roster.") && e.command !== "roster.apply_upload",
    );
    expect(entries.map((e) => [e.command, e.actor.name, (e.detail as { reason: string | null }).reason])).toEqual([
      ["roster.edit_parcel", "Dana Whitfield", "Readdressed by the county"],
      ["roster.remove_owner", "Dana Whitfield", "Died"],
      ["roster.remove_parcel", "Dana Whitfield", "Replatted into A2"],
      ["roster.add_owner", "Dana Whitfield", "Sale recorded 2026-11-10"],
      ["roster.remove_owner", "Dana Whitfield", "Sale recorded 2026-11-10"],
      ["roster.add_parcel", "Dana Whitfield", null],
      ["roster.add_representative", "Dana Whitfield", null],
      ["roster.remove_representative", "Dana Whitfield", "Left the LLC"],
    ]);
    expect(entries[0]?.detail).toMatchObject({
      parcel: "B8",
      changes: { propertyAddress: { from: "8 Ibis Lane", to: "8 Ibis Lane North" } },
    });
    expect(entries[1]?.detail).toMatchObject({ parcel: "A1", owner: "Carlos Mendez", losingAccess: ["Carlos Mendez"] });
    expect(entries[2]?.detail).toMatchObject({ parcel: "B7", owners: ["Pat Alvarez"], losingAccess: [] });
  });

  it("records that an e-mail or telephone changed, never the value (D-061)", async () => {
    const { associationId, manager } = await association();
    await run(applyRosterUpload, manager, { associationId, csv: FIRST_UPLOAD });
    const gus = await ownerId(associationId, "Gus Hale");
    const maria = await ownerId(associationId, "Maria Mendez");

    await run(editOwner, manager, {
      associationId,
      ownerId: gus,
      changes: {
        mailingAddress: "40 Elm Street\nColumbus, OH 43215",
        noticeEmail: { address: "gus.hale@example.com", consentedOn: "2026-11-02", consentSource: "Signed form, mailed" },
        telephone: "(614) 555-0177",
      },
    });
    await run(editOwner, manager, {
      associationId,
      ownerId: maria,
      changes: {
        noticeEmail: { address: "maria.m@example.com", consentedOn: "2026-11-09", consentSource: "Signed form" },
        telephone: "239.555.0150",
      },
    });
    await run(editOwner, manager, { associationId, ownerId: gus, changes: { telephone: null } });

    expect(await getRosterOwner(database, associationId, gus)).toMatchObject({
      mailingAddress: "40 Elm Street\nColumbus, OH 43215",
      noticeEmail: { address: "gus.hale@example.com", consentedOn: "2026-11-02" },
      telephone: null,
    });

    // Removing a notice e-mail is a revocation of consent (ticket 12), not an edit.
    expect(
      await refusal(
        run(editOwner, manager, {
          associationId,
          ownerId: maria,
          changes: { noticeEmail: { address: "", consentedOn: "", consentSource: "" } },
        }),
      ),
    ).toBe("A notice e-mail is removed only when the owner revokes consent.");
    expect(
      await refusal(
        run(editOwner, manager, {
          associationId,
          ownerId: maria,
          changes: { noticeEmail: { address: "maria@example.org", consentedOn: "", consentSource: "" } },
        }),
      ),
    ).toBe("A notice e-mail needs the date and source of the owner's signed consent (D-061).");

    const entries = (await listAuditEntries(database, associationId)).filter((e) => e.command === "roster.edit_owner");
    expect(entries.map((e) => e.detail)).toEqual([
      {
        owner: "Gus Hale",
        changes: {
          mailingAddress: { from: "8 Ibis Lane", to: "40 Elm Street\nColumbus, OH 43215" },
          noticeEmail: "added",
          emailConsentedOn: { from: null, to: "2026-11-02" },
          emailConsentSource: { from: null, to: "Signed form, mailed" },
          telephone: "changed",
        },
        reason: null,
      },
      {
        owner: "Maria Mendez",
        changes: {
          noticeEmail: "changed",
          emailConsentedOn: { from: "2026-03-02", to: "2026-11-09" },
          emailConsentSource: { from: "Signed consent form", to: "Signed form" },
          telephone: "added",
        },
        reason: null,
      },
      { owner: "Gus Hale", changes: { telephone: "removed" }, reason: null },
    ]);

    // No entry anywhere in the log holds any value these owners ever had.
    const log = JSON.stringify(await listAuditEntries(database, associationId));
    for (const value of [
      MARIA_EMAIL,
      "maria.m@example.com",
      "gus.hale@example.com",
      GUS_PHONE,
      "(614) 555-0177",
      "239.555.0150",
    ]) {
      expect(log).not.toContain(value);
    }
  });

  it("keeps names and parcel identifications unique, matched as the upload matches them", async () => {
    const { associationId, manager } = await association();
    await run(applyRosterUpload, manager, { associationId, csv: FIRST_UPLOAD });
    const gus = await ownerId(associationId, "Gus Hale");
    expect(await refusal(run(editOwner, manager, { associationId, ownerId: gus, changes: { name: "pat alvarez" } }))).toBe(
      "Pat Alvarez is already on the Roster.",
    );
    expect(
      await refusal(
        run(addParcel, manager, {
          associationId,
          parcelIdentification: "b 7",
          propertyAddress: "7 Ibis Lane",
          owner: { ownerId: gus },
        }),
      ),
    ).toBe("Parcel B7 is already on the Roster.");
    expect(
      await refusal(
        run(editParcel, manager, {
          associationId,
          parcelId: await parcelRowId(associationId, "B8"),
          changes: { parcelIdentification: "a1" },
        }),
      ),
    ).toBe("Parcel ID A1 is already on the Roster.");
  });
});
