import AxeBuilder from "@axe-core/playwright";
import { expect as baseExpect, type Page } from "@playwright/test";

import { PASSWORD } from "../integration/support";
import { totpCode } from "../support/totp";

/**
 * Driving the Workspace as a Manager does: accepting an invitation, enrolling an
 * authenticator and signing in, with an axe check where a page is first shown.
 */

// Each sign-in step hashes or checks a password with scrypt on the server, so it
// is slower than a page view; allow for a busy machine.
export const expect = baseExpect.configure({ timeout: 30_000 });

export async function expectAxeClean(page: Page) {
  // Next.js streams a page's metadata after its body, so the heading a test waits
  // for can show before the <title> arrives. Scan the settled page: every page
  // has a title, and axe would otherwise fail on one it hasn't received yet.
  await expect(page).toHaveTitle(/\S/);
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations).toEqual([]);
}

/** Puts `text` on the clipboard and pastes it into the focused field, as a person would. */
export async function pasteInto(page: Page, label: string, text: string) {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate((value) => navigator.clipboard.writeText(value), text);
  await page.getByLabel(label).focus();
  await page.keyboard.press("ControlOrMeta+V");
  await expect(page.getByLabel(label)).toHaveValue(text);
}

/** Accepts an invitation with a new login and enrols; returns the authenticator's key. */
export async function acceptAndEnrol(page: Page, link: string, name: string): Promise<string> {
  await page.goto(link);
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("CAM licence number").fill("CAM 77001");
  await page.getByLabel("Choose a password").fill(PASSWORD);
  await page.getByRole("button", { name: "Accept and continue" }).click();

  await expect(page.getByRole("heading", { name: "Set up your authenticator app" })).toBeVisible();
  const setupKey = (await page.getByTestId("setup-key").textContent())!.trim();
  await expect(page.getByRole("list", { name: "Backup codes" }).getByRole("listitem")).toHaveCount(10);
  await expectAxeClean(page);

  await pasteInto(page, "Authentication code", totpCode(setupKey));
  await page.getByRole("button", { name: "Finish setting up" }).click();
  // Wait for enrolment to finish: a page opened before then finds no authenticator and sends the Manager back to set-up.
  await expect(page.getByTestId("setup-key")).toHaveCount(0);
  return setupKey;
}

export async function signIn(page: Page, email: string, setupKey: string) {
  await page.getByLabel("E-mail address").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Enter your code" })).toBeVisible();
  // The next 30-second code: Better Auth accepts the previous, current and next.
  await pasteInto(page, "Authentication code", totpCode(setupKey, new Date(), 1));
  await page.getByRole("button", { name: "Continue" }).click();
}
