import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import { address, NOT_LAUNCHED, OFFLINE } from "./addresses";

async function expectAxeClean(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(results.violations).toEqual([]);
}

test.describe("Heron Reach Public Site", () => {
  test("the homepage serves at its subdomain with the demo banner, no-index and the Notices link", async ({ page }) => {
    const response = await page.goto(address("heronreach-demo"));
    expect(response?.status()).toBe(200);

    await expect(page.getByRole("heading", { level: 1, name: "Heron Reach" })).toBeVisible();
    await expect(page.getByText("Demonstration: not a real association")).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    await expect(page.getByText("Bayline Community Management")).toBeVisible();
    await expect(page.getByRole("link", { name: "office@bayline.example.com" })).toBeVisible();
    // The seed's description and photo (ticket 03).
    await expect(page.getByText("Heron Reach is a community of 120 homes")).toBeVisible();
    const photo = page.getByRole("img", { name: /heron standing in the lake at sunrise/ });
    await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await expectAxeClean(page);

    await page.getByRole("link", { name: "Notices", exact: true }).click();
    await expect(page).toHaveURL(address("heronreach-demo", "/notices"));
  });

  test("the Notices Page has an empty Upcoming list", async ({ page }) => {
    const response = await page.goto(address("heronreach-demo", "/notices"));
    expect(response?.status()).toBe(200);

    await expect(page.getByRole("heading", { level: 1, name: "Notices" })).toBeVisible();
    const upcoming = page.getByRole("region", { name: "Upcoming" });
    await expect(upcoming).toContainText("No upcoming meetings have been noticed.");
    await expect(page.getByText("Demonstration: not a real association")).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    await expectAxeClean(page);
  });
});

test.describe("addresses that serve no Association content", () => {
  for (const [label, host, hidden] of [
    ["an unknown subdomain", "nobody-here", null],
    ["an Association that hasn't launched", NOT_LAUNCHED, `Hidden ${NOT_LAUNCHED}`],
    ["an Association that is offline", OFFLINE, `Hidden ${OFFLINE}`],
  ] as const) {
    test(label, async ({ page }) => {
      for (const path of ["/", "/notices"]) {
        const response = await page.goto(address(host, path));
        expect(response?.status()).toBe(404);
        await expect(page.getByRole("heading", { name: "No website here" })).toBeVisible();
        if (hidden) await expect(page.getByText(hidden)).toHaveCount(0);
        await expect(page.getByText("Hidden Firm")).toHaveCount(0);
      }
    });
  }

  test("a surface's address can't reach another surface's routes", async ({ page }) => {
    expect((await page.goto(address("app", "/site/heronreach-demo")))?.status()).toBe(404);
    expect((await page.goto(address("heronreach-demo", "/workspace")))?.status()).toBe(404);
    expect((await page.goto(address("staff", "/site/heronreach-demo/notices")))?.status()).toBe(404);
  });
});

test.describe("app. and staff.", () => {
  test("each responds as its own surface", async ({ page }) => {
    const workspace = await page.goto(address("app"));
    expect(workspace?.status()).toBe(200);
    expect(workspace?.headers()["x-robots-tag"]).toContain("noindex");
    // Nobody is signed in, so the Workspace asks for sign-in.
    await expect(page).toHaveURL(address("app", "/sign-in"));
    await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();

    const staff = await page.goto(address("staff"));
    expect(staff?.status()).toBe(200);
    expect(staff?.headers()["x-robots-tag"]).toContain("noindex");
    // Nobody is signed in, so the Staff Console asks for a staff sign-in.
    await expect(page).toHaveURL(address("staff", "/sign-in"));
    await expect(page.getByText("Mercurius HOA Staff Console")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
  });

  test("cookies never cross addresses", async ({ page, context }) => {
    await page.goto(address("app"));
    await page.goto(address("staff"));

    // Each surface sets its session cookie only at sign-in (manager-sign-in.spec.ts,
    // staff-console.spec.ts, which also shows the staff cookie stays on staff.).
    expect(await context.cookies()).toEqual([]);

    // allHeaders() includes the Cookie header the browser's network stack adds.
    const cookieSentTo = async (label: string) =>
      (await (await page.goto(address(label)))?.request().allHeaders())?.["cookie"] ?? "";
    const sent = {
      "app.localhost": await cookieSentTo("app"),
      "staff.localhost": await cookieSentTo("staff"),
      "heronreach-demo.localhost": await cookieSentTo("heronreach-demo"),
    };

    expect(sent["app.localhost"]).toBe("");
    expect(sent["staff.localhost"]).toBe("");
    expect(sent["heronreach-demo.localhost"]).toBe("");
  });
});
