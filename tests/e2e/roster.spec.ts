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

  // ---- Editing an owner: the e-mail needs its consent ----
  await page.getByRole("link", { name: "Pat Alvarez" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Pat Alvarez" })).toBeVisible();
  await expectAxeClean(page);
  const edit = page.getByRole("form", { name: "Edit this owner" });
  await edit.getByLabel("Notice e-mail (optional)").fill("pat.alvarez@example.com");
  await edit.getByRole("button", { name: "Save the owner" }).click();
  await expect(edit.getByRole("alert")).toContainText(
    "A notice e-mail needs the date and source of the owner's signed consent (D-061).",
  );
  await edit.getByLabel("Consent date").fill("2026-11-02");
  await edit.getByLabel("Consent source").fill("Signed consent form");
  await edit.getByLabel("Telephone (optional)").fill("(239) 555-0171");
  await edit.getByRole("button", { name: "Save the owner" }).click();
  await expect(edit.getByRole("status")).toHaveText("Saved.");
  await expect(edit.getByLabel("Notice e-mail (optional)")).toHaveValue("pat.alvarez@example.com");
  await expectAxeClean(page);

  // The change log names the fields, never the values (D-061).
  await page.goto(roster);
  await expect(history.first()).toContainText("Changed Pat Alvarez's notice e-mail, consent date, consent source, telephone");
  await expect(page.getByText("pat.alvarez@example.com")).toHaveCount(0);
  await expect(page.getByText("(239) 555-0171")).toHaveCount(0);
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
