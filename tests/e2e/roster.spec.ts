import { readFile } from "node:fs/promises";

import { test } from "@playwright/test";

import { createAssociation } from "@/server/associations/commands";
import { systemClock } from "@/server/clock/clock";
import { createCommandRunner } from "@/server/commands/command";
import { createDatabase } from "@/server/db/database";
import { MemoryTransport } from "@/server/mail/transport";
import { inviteManager } from "@/server/people/invitations";
import { ROSTER_TEMPLATE } from "@/server/roster/roster-csv";
import { STAFF, uniqueEmail, uniqueSubdomain } from "../integration/support";
import { address } from "./addresses";
import { acceptAndEnrol, expect, expectAxeClean } from "./workspace";

/**
 * Ticket 11: the Manager loads the Roster by CSV. A file with problems is shown
 * row by row and nothing is saved; a clean file is previewed and applied. A
 * re-upload is a diff that names everyone who would lose access and needs
 * confirming. The Manager then edits an owner. axe runs on the upload, preview
 * and edit screens.
 *
 * Ticket 12: the Manager records Pat's consent from a signed form, then a
 * revocation that deletes the address and keeps the dates, and exports the
 * Roster without and then with contacts, each export logged (D-061).
 */

test.describe.configure({ timeout: 300_000 });

const database = createDatabase();
test.afterAll(() => database.close());

const mailer = new MemoryTransport();
const run = createCommandRunner({ database, clock: systemClock, mailer });

const quote = (cell: string) => (/[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell);
function csv(...rows: string[][]): Buffer {
  const lines = rows.map((cells) => [...cells, ...Array(10 - cells.length).fill("")].map(quote).join(","));
  return Buffer.from([ROSTER_TEMPLATE.trim(), ...lines].join("\r\n"));
}

const FIRST = csv(
  ["99-46-24-01-00100.0010", "4501 Heron Reach Boulevard", "Maria Mendez", "4501 Heron Reach Boulevard"],
  ["99-46-24-01-00100.0010", "4501 Heron Reach Boulevard", "Carlos Mendez", "4501 Heron Reach Boulevard"],
  ["99-46-24-01-00100.0020", "4505 Heron Reach Boulevard", "Pat Alvarez", "4505 Heron Reach Boulevard"],
  ["99-46-24-01-00200.0010", "4301 Egret Run", "Gus Hale", "4301 Egret Run"],
  ["99-46-24-01-00300.0010", "4601 Spoonbill Court", "Sandpiper Holdings LLC", "PO Box 9", "Daniel Price", "Managing member"],
);

test("a Manager loads the Roster by CSV, confirms a diff's named removals, and edits an owner", async ({ page }) => {
  const associationId = await signedInManager(page);
  const roster = address("app", `/associations/${associationId}/roster`);

  await page.goto(roster);
  await expect(page.getByRole("heading", { level: 1, name: "Roster" })).toBeVisible();
  await page.getByRole("link", { name: "Load the Roster from a CSV" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Upload the Roster" })).toBeVisible();
  await expectAxeClean(page);

  // ---- A file with problems: every one shown, nothing saved ----
  const upload = page.getByRole("form", { name: "Upload a Roster CSV" });
  await upload.getByLabel("Roster CSV").setInputFiles({
    name: "roster.csv",
    mimeType: "text/csv",
    buffer: csv(
      ["99-46-24-01-00100.0010", "4501 Heron Reach Boulevard", ""],
      ["99-46-24-01-00100.0020", "4505 Heron Reach Boulevard", "Pat Alvarez", "4505 Heron Reach Boulevard", "", "", "pat@example.com"],
    ),
  });
  await upload.getByRole("button", { name: "Check the file" }).click();
  const problems = page.getByRole("region", { name: "2 problems in roster.csv" });
  await expect(problems.getByRole("row")).toHaveText([
    /^RowProblem$/,
    "2Owner name and Mailing address are empty.",
    "3A notice e-mail needs the date and source of the owner's signed consent (D-061).",
  ]);
  await expect(page.getByRole("form", { name: "Apply this upload" })).toHaveCount(0);
  await expectAxeClean(page);

  // ---- A clean first upload: all added, nothing to confirm ----
  await upload.getByLabel("Roster CSV").setInputFiles({ name: "roster.csv", mimeType: "text/csv", buffer: FIRST });
  await upload.getByRole("button", { name: "Check the file" }).click();
  const preview = page.getByRole("region", { name: "What roster.csv would change" });
  await expect(preview).toContainText("5 rows, 4 Parcels: 4 added, 0 changed, 0 removed and 0 unchanged.");
  await expectAxeClean(page);
  await preview.getByRole("button", { name: "Apply to the Roster" }).click();

  await expect(page).toHaveURL(roster + "?uploaded=1");
  await expect(page.getByRole("status").first()).toContainText("The upload was applied to the Roster.");
  const parcels = page.getByRole("region", { name: "Every Parcel" }).getByRole("row");
  await expect(parcels).toHaveText([
    /^Parcel IDProperty addressOwners$/,
    "99-46-24-01-00100.00104501 Heron Reach BoulevardMaria MendezCarlos Mendez",
    "99-46-24-01-00100.00204505 Heron Reach BoulevardPat Alvarez",
    "99-46-24-01-00200.00104301 Egret RunGus Hale",
    "99-46-24-01-00300.00104601 Spoonbill CourtSandpiper Holdings LLC",
  ]);
  await expectAxeClean(page);

  // ---- A re-upload: Gus's Parcel sold to Lee Chen, Carlos taken off; both named ----
  await page.getByRole("link", { name: "Upload a new Roster CSV" }).click();
  await upload.getByLabel("Roster CSV").setInputFiles({
    name: "roster-december.csv",
    mimeType: "text/csv",
    buffer: csv(
      ["99-46-24-01-00100.0010", "4501 Heron Reach Boulevard", "Maria Mendez", "4501 Heron Reach Boulevard"],
      ["99-46-24-01-00100.0020", "4505 Heron Reach Boulevard", "Pat Alvarez", "4505 Heron Reach Boulevard"],
      ["99-46-24-01-00200.0010", "4301 Egret Run", "Lee Chen", "4301 Egret Run"],
      ["99-46-24-01-00300.0010", "4601 Spoonbill Court", "Sandpiper Holdings LLC", "PO Box 9", "Daniel Price", "Managing member"],
    ),
  });
  await upload.getByRole("button", { name: "Check the file" }).click();
  const diff = page.getByRole("region", { name: "What roster-december.csv would change" });
  await expect(diff).toContainText("These people would lose Owner Area access");
  await expect(diff.getByRole("listitem").filter({ hasText: /^(Carlos Mendez|Gus Hale)$/ })).toHaveCount(2);
  await expect(diff).toContainText("99-46-24-01-00200.0010: adds Lee Chen; removes Gus Hale");
  await expectAxeClean(page);

  const apply = diff.getByRole("form", { name: "Apply this upload" });
  await apply.getByRole("button", { name: "Apply to the Roster" }).click();
  await expect(apply.getByRole("alert")).toContainText(
    "This upload ends Owner Area access for Carlos Mendez and Gus Hale. Confirm the removals to apply it.",
  );
  await apply.getByLabel("I confirm the removals").check();
  await apply.getByLabel("Reason (optional)").fill("December roster check");
  await apply.getByRole("button", { name: "Apply to the Roster" }).click();
  await expect(page).toHaveURL(roster + "?uploaded=1");
  await expect(parcels.nth(3)).toHaveText("99-46-24-01-00200.00104301 Egret RunLee Chen");
  const history = page.getByRole("region", { name: "Latest changes" }).getByRole("listitem");
  await expect(history.first()).toContainText("Uploaded the Roster CSV: 0 Parcels added, 2 changed, 0 removed");
  await expect(history.first()).toContainText("Ended Owner Area access for Carlos Mendez, Gus Hale, confirmed.");
  await expect(history.first()).toContainText("Reason: December roster check");

  // ---- Editing an owner ----
  await page.getByRole("link", { name: "Pat Alvarez" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Pat Alvarez" })).toBeVisible();
  const ownerPage = page.url();
  await expectAxeClean(page);
  const edit = page.getByRole("form", { name: "Edit this owner" });
  await edit.getByLabel("Telephone (optional)").fill("(239) 555-0171");
  await edit.getByRole("button", { name: "Save the owner" }).click();
  await expect(edit.getByRole("status")).toHaveText("Saved.");

  // ---- Ticket 12: consent from a signed form, with its date and source (D-061) ----
  const consent = page.getByRole("region", { name: "E-mail notice consent" });
  await expect(consent).toContainText("No consent on file.");
  const record = consent.getByRole("form", { name: "Record the consent" });
  await record.getByLabel("Notice e-mail").fill("pat.alvarez@example.com");
  await record.getByRole("button", { name: "Record the consent" }).click();
  await expect(record.getByRole("alert")).toContainText(
    "A notice e-mail needs the date and source of the owner's signed consent (D-061).",
  );
  await expect(record.getByLabel("Notice e-mail")).toHaveValue("pat.alvarez@example.com");
  await record.getByLabel("Date of the signed form").fill("2026-11-02");
  await record.getByLabel("Source of the signed form").fill("Signed consent form, returned by mail");
  await record.getByRole("button", { name: "Record the consent" }).click();
  await expect(page).toHaveURL(`${ownerPage}?consent=recorded`);
  await expect(page.getByRole("status").first()).toHaveText("E-mail consent recorded.");
  await expect(consent).toContainText("pat.alvarez@example.com");
  await expect(consent).toContainText("November 2, 2026, Signed consent form, returned by mail");
  await expectAxeClean(page);

  // ---- A revocation deletes the address and keeps the dates (§ 720.303(4)(a)7) ----
  await consent.getByText("Record a revocation of consent").click();
  const revoke = consent.getByRole("form", { name: "Record a revocation of consent" });
  await revoke.getByLabel("Date of the revocation").fill("2026-11-20");
  await revoke.getByLabel("How it was received").fill("Letter to the Manager");
  await expectAxeClean(page);
  await revoke.getByRole("button", { name: "Record the revocation and delete the e-mail" }).click();
  await expect(page).toHaveURL(`${ownerPage}?consent=revoked`);
  await expect(page.getByRole("status").first()).toHaveText(
    "Revocation recorded. The notice e-mail was deleted from the Roster.",
  );
  await expect(consent).toContainText("Consent givenNovember 2, 2026, Signed consent form, returned by mail");
  await expect(consent).toContainText("RevokedNovember 20, 2026, Letter to the Manager. The e-mail was deleted.");
  await expect(page.getByText("pat.alvarez@example.com")).toHaveCount(0);
  await expectAxeClean(page);

  // The change log says what happened, never the values (D-061).
  await page.goto(roster);
  await expect(history.nth(0)).toContainText(
    "Recorded Pat Alvarez's revocation of e-mail consent: consent given 2026-11-02, revoked 2026-11-20 (Letter to the Manager). The e-mail was deleted",
  );
  await expect(history.nth(1)).toContainText("Recorded Pat Alvarez's e-mail consent, signed 2026-11-02");
  await expect(history.nth(2)).toContainText("Changed Pat Alvarez's telephone");
  await expect(page.getByText("pat.alvarez@example.com")).toHaveCount(0);
  await expect(page.getByText("(239) 555-0171")).toHaveCount(0);

  // ---- Exports leave out e-mail and telephone unless included, and each is logged ----
  const exportForm = page.getByRole("form", { name: "Export the Roster" });
  await expectAxeClean(page);
  const download = async () => {
    const [file] = await Promise.all([
      page.waitForEvent("download"),
      exportForm.getByRole("button", { name: "Download the Roster CSV" }).click(),
    ]);
    return { name: file.suggestedFilename(), text: await readFile(await file.path(), "utf8") };
  };
  const plain = await download();
  expect(plain.name).toMatch(/^roster-\d{4}-\d{2}-\d{2}\.csv$/);
  expect(plain.text.split("\r\n")[0]).toBe(
    "Parcel ID,Property address,Owner name,Mailing address,Representative,Representative basis",
  );
  expect(plain.text).not.toContain("(239) 555-0171");

  await exportForm.getByLabel("Include notice e-mails and telephones").check();
  const full = await download();
  expect(full.name).toMatch(/^roster-\d{4}-\d{2}-\d{2}-with-contacts\.csv$/);
  expect(full.text.split("\r\n")[0]).toBe(ROSTER_TEMPLATE.trim());
  expect(full.text).toContain("Pat Alvarez,4505 Heron Reach Boulevard,,,,,,(239) 555-0171");

  await page.reload();
  await expect(history.nth(0)).toContainText("Exported the Roster, with notice e-mails and telephones");
  await expect(history.nth(1)).toContainText("Exported the Roster, without notice e-mails or telephones");
});

/** A fresh Association with a signed-in Manager; returns its id. */
async function signedInManager(page: import("@playwright/test").Page): Promise<string> {
  const { associationId } = await run(createAssociation, STAFF, {
    legalName: "Egret Point Homeowners' Association, Inc.",
    county: "Lee",
    subdomain: uniqueSubdomain("e2e"),
    demo: false,
  });
  const email = uniqueEmail("e2e");
  await run(inviteManager, STAFF, { associationId, email });
  const link = mailer.linksTo(email).find((url) => url.includes("/invitation/"))!;
  await acceptAndEnrol(page, link, "Sam Egret");
  await expect(page).toHaveURL(address("app", `/associations/${associationId}`));
  return associationId;
}
