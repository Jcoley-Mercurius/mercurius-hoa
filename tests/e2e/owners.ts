import type { Page } from "@playwright/test";

import { PASSWORD } from "../integration/support";
import { address } from "./addresses";
import { expect } from "./workspace";

/** An invited Owner of a Parcel accepts with a new login, then signs in to their Owner Area. */
export async function acceptAndSignIn(page: Page, { subdomain, email, invitation }: { subdomain: string; email: string; invitation: string }) {
  await page.goto(invitation);
  await page.getByRole("checkbox", { name: /^I own Parcel/ }).check();
  await page.getByLabel("Choose a password").fill(PASSWORD);
  await page.getByRole("button", { name: "Accept and set up my login" }).click();
  await expect(page).toHaveURL(address(subdomain, "/sign-in?accepted=1"));
  await page.getByLabel("E-mail address").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(address(subdomain, "/owner-area"));
}
