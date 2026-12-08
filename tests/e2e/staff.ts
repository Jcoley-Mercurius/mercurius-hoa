import type { Page } from "@playwright/test";

import { PASSWORD } from "../integration/support";
import { totpCode } from "../support/totp";
import { address } from "./addresses";
import { expect, expectAxeClean, pasteInto } from "./workspace";

/** Signs a new staff login in for the first time, enrolling its authenticator. Returns the key. */
export async function firstStaffSignIn(page: Page, email: string): Promise<string> {
  await page.goto(address("staff"));
  await expect(page).toHaveURL(address("staff", "/sign-in"));
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
  await expectAxeClean(page);

  await page.getByLabel("Mercurius e-mail address").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page.getByRole("heading", { name: "Set up your authenticator app" })).toBeVisible();
  await expect(page.getByText("Mercurius Staff sign in with a password and a code")).toBeVisible();
  const setupKey = (await page.getByTestId("setup-key").textContent())!.trim();
  await expectAxeClean(page);
  await pasteInto(page, "Authentication code", totpCode(setupKey));
  await page.getByRole("button", { name: "Finish setting up" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Associations" })).toBeVisible();
  return setupKey;
}
