import { expect, test, type Page } from "@playwright/test";

import { scrollBoxProblems } from "./layout-keyboard";

/**
 * The layout spec's wide-table check (#222), on small pages that are right or
 * wrong on purpose: it must fail a box a keyboard can't reach, even one a script
 * could focus and scroll.
 */

const WIDE = `<div style="width:2000px">Wide</div>`;
const box = (attributes: string, content = WIDE) => `<div id="box" ${attributes} style="width:200px;overflow-x:auto">${content}</div>`;
const show = (page: Page, body: string) => page.setContent(`<!doctype html><title>Check</title><a href="#before">Before</a>${body}<a href="#after">After</a>`);

test("fails a box a script can focus and scroll but Tab can't reach", async ({ page }) => {
  await show(page, box(`tabindex="-1"`));
  // What the check used to accept: focus put on the box by a script, then an arrow key.
  await page.locator("#box").focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => page.locator("#box").evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);

  expect(await scrollBoxProblems(page)).toEqual({ boxes: 1, problems: ["Tab doesn't reach the box “Wide”"] });
});

test("fails a box whose only link Tab skips", async ({ page }) => {
  await show(page, box(`tabindex="-1"`, `<div style="width:2000px"><a href="#x" tabindex="-1">Wide</a></div>`));
  expect((await scrollBoxProblems(page)).problems).toEqual(["Tab doesn't reach the box “Wide”"]);
});

test("fails a box behind a control that holds focus", async ({ page }) => {
  await show(page, `<button onkeydown="if (event.key === 'Tab') event.preventDefault()">Trap</button>${box(`tabindex="0"`)}`);
  expect((await scrollBoxProblems(page)).problems).toEqual(["Tab doesn't reach the box “Wide”"]);
});

test("fails a box Tab reaches that ignores the arrow keys", async ({ page }) => {
  await show(page, box(`tabindex="0" onkeydown="if (event.key === 'ArrowRight') event.preventDefault()"`));
  expect((await scrollBoxProblems(page)).problems).toEqual(["the box “Wide” doesn't scroll with the arrow keys"]);
});

test("passes boxes reached with Tab, on themselves or a link in them, wherever focus was before", async ({ page }) => {
  await show(page, `${box(`tabindex="0"`)}${box(`tabindex="-1"`, `<div style="width:2000px"><a href="#x">Wide</a></div>`)}`);
  await page.getByRole("link", { name: "After" }).focus();
  const before = await page.locator("body").innerHTML();
  expect(await scrollBoxProblems(page)).toEqual({ boxes: 2, problems: [] });
  expect(await page.locator("body").innerHTML()).toBe(before);
});
