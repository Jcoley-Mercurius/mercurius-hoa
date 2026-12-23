import { expect, test, type Page } from "@playwright/test";

import { reachedByTab, scrollBoxProblems, tabProblems } from "./layout-keyboard";

/**
 * The layout spec's own keyboard checks (#222), on small pages that are right or
 * wrong on purpose: they must fail what a keyboard can't reach, even where a
 * script could put focus on it.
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

test("finds the fields Tab reaches from the top of the page, and not one behind a control that holds focus", async ({ page }) => {
  const date = (id: string) => `<input type="date" id="${id}">`;
  await show(page, `${date("first")}<button onkeydown="if (event.key === 'Tab') event.preventDefault()">Trap</button>${date("behind")}`);
  // What the check used to accept: focus put on the field by a script, then Shift+Tab and Tab near it.
  await page.locator("#behind").focus();
  await expect(page.locator("#behind")).toBeFocused();

  expect(await reachedByTab(page, [page.locator("#first"), page.locator("#behind")])).toEqual([true, false]);
});

test("passes a page whose every control Tab and Shift+Tab reach in order, and leaves it as it was", async ({ page }) => {
  await show(page, `<button>Middle</button><input type="date">`);
  const before = await page.locator("body").innerHTML();
  expect(await tabProblems(page)).toEqual({ stops: 4, forwards: [], backwards: [], hidden: [], bare: [] });
  expect(await page.locator("body").innerHTML()).toBe(before);
});

test("fails a page whose first or last control only a script can reach", async ({ page }) => {
  // Something before the first control, and after the last, that turns focus away as it arrives from outside.
  const away = (id: string, to: string) =>
    `<a href="#${id}" id="${id}" onfocus="if (!event.relatedTarget || event.relatedTarget.tabIndex < 0) document.getElementById('${to}').focus()">${id}</a>`;
  await page.setContent(
    `<!doctype html><title>Check</title>${away("first", "second")}<a href="#s" id="second">second</a><a href="#t" id="third">third</a>${away("last", "third")}`,
  );
  const { forwards, backwards } = await tabProblems(page);
  expect(forwards[0]).toContain("the top of the page goes to <a> “second”, not <a> “first”");
  expect(backwards[0]).toContain("the end of the page goes to <a> “third”, not <a> “last”");
});
