import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Locator, Page } from "@playwright/test";

/**
 * What the layout and keyboard spec (#222) measures on a page, and the results
 * it keeps. Every check returns its problems instead of throwing, so one failure
 * doesn't hide the next: each becomes a row, pass or fail, in the results table
 * CI keeps beside the pictures.
 */

/** Phone and desktop, in CSS pixels. */
export const WIDTHS = [1440, 390] as const;
/** For the Notice page, which was wider than a phone's window: the smallest phone and a tablet as well (#226). */
export const NOTICE_WIDTHS = [1440, 768, 390, 320] as const;
export type Width = (typeof NOTICE_WIDTHS)[number];
const HEIGHT: Record<Width, number> = { 1440: 900, 768: 1024, 390: 844, 320: 568 };

const RESULTS = "test-results/layout-keyboard";

export interface Row {
  page: string;
  state: string;
  width: Width;
  check: string;
  /** Empty when it passed. */
  problems: string[];
  at: string;
}

/** Rows and pictures of one test. Kept on disk, since a failed test starts a new worker. */
export class Results {
  readonly #rows: Row[] = [];

  constructor(readonly name: string) {
    mkdirSync(RESULTS, { recursive: true });
  }

  add(row: Omit<Row, "at">) {
    this.#rows.push({ ...row, at: new Date().toISOString() });
    writeFileSync(join(RESULTS, `${this.name}.json`), JSON.stringify(this.#rows, null, 1));
  }

  picture(name: string): string {
    return join(RESULTS, "pictures", `${name.replace(/[^\w]+/g, "-").toLowerCase()}.png`);
  }
}

export function readResults(): Row[] {
  return readdirSync(RESULTS)
    .filter((file) => file.endsWith(".json"))
    .flatMap((file) => JSON.parse(readFileSync(join(RESULTS, file), "utf8")) as Row[]);
}

/** The results table, with the commit and browser they were measured on. */
export function writeTable(rows: Row[], heading: string) {
  const cell = (text: string) => text.replace(/\|/g, "\\|").replace(/\s+/g, " ");
  const lines = rows.map((row) =>
    [row.page, row.state, `${row.width} px`, row.check, row.problems.length ? "FAIL" : "pass", row.problems.join("; "), row.at]
      .map(cell)
      .join(" | "),
  );
  writeFileSync(
    join(RESULTS, "results.md"),
    [heading, "", "| Page | State | Width | Check | Result | Problems | UTC |", "|---|---|---|---|---|---|---|", ...lines.map((l) => `| ${l} |`), ""].join("\n"),
  );
}

export async function setWidth(page: Page, width: Width) {
  await page.setViewportSize({ width, height: HEIGHT[width] });
}

export async function openEverything(page: Page) {
  await page.evaluate(() => {
    for (const details of document.querySelectorAll("details")) details.open = true;
  });
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

export interface LayoutProblems {
  sideways: string[];
  cutOff: string[];
  covered: string[];
}

/** Whether the page scrolls sideways, and any text or control cut off or covered. */
export async function layoutProblems(page: Page): Promise<LayoutProblems> {
  return page.evaluate(() => {
    const name = (el: Element) =>
      `<${el.tagName.toLowerCase()}> “${(el.textContent || (el as HTMLInputElement).name || "").trim().replace(/\s+/g, " ").slice(0, 50)}”`;
    const add = (list: string[], text: string) => {
      if (!list.includes(text)) list.push(text);
    };
    const ancestors = (el: Element) => {
      const list: Element[] = [];
      for (let at: Element | null = el; at && at !== document.body; at = at.parentElement) list.push(at);
      return list;
    };
    const scrolls = (el: Element) => /auto|scroll/.test(getComputedStyle(el).overflowX);
    /** Text for screen readers only is meant not to be seen. */
    const readOnlyAloud = (el: Element) =>
      ancestors(el).some((at) => {
        const box = at.getBoundingClientRect();
        return getComputedStyle(at).position === "absolute" && box.width <= 1 && box.height <= 1;
      });

    const sideways: string[] = [];
    const cutOff: string[] = [];
    const covered: string[] = [];

    window.scrollTo(0, 0);
    // The checks at the width before leave a wide table scrolled along.
    for (const el of document.querySelectorAll("*")) if (el.scrollLeft !== 0) el.scrollLeft = 0;
    const width = document.documentElement.clientWidth;
    const content = document.documentElement.scrollWidth;
    if (content > width) {
      sideways.push(`the page is ${content} px wide in a ${width} px window`);
      const wide = [...document.body.querySelectorAll("*")].filter(
        (el) => el.checkVisibility() && el.getBoundingClientRect().right > width + 1 && !ancestors(el).slice(1).some(scrolls),
      );
      // The outermost ones that cause it.
      for (const el of wide.filter((el) => !wide.includes(el.parentElement!)).slice(0, 5)) {
        sideways.push(`${name(el)} ends at ${Math.round(el.getBoundingClientRect().right)} px`);
      }
    }

    // Every piece of text a sighted person should be able to read.
    const texts: { el: Element; range: Range }[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const el = node.parentElement!;
      if (!node.textContent!.trim() || el.closest("script,style,template,noscript,select,textarea,next-route-announcer")) continue;
      if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || readOnlyAloud(el)) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      texts.push({ el, range });
    }

    for (const { el, range } of texts) {
      for (const box of range.getClientRects()) {
        if (box.width === 0) continue;
        for (const at of ancestors(el)) {
          const style = getComputedStyle(at);
          const edge = at.getBoundingClientRect();
          if (/hidden|clip/.test(style.overflowX) && (box.right > edge.right + 1 || box.left < edge.left - 1)) add(cutOff, name(el));
          if (/hidden|clip/.test(style.overflowY) && (box.bottom > edge.bottom + 1 || box.top < edge.top - 1)) add(cutOff, name(el));
          if (scrolls(at)) break;
        }
        if (box.left < -1) add(cutOff, `${name(el)} starts left of the window`);
      }
    }
    for (const button of document.querySelectorAll("button")) {
      if (button.checkVisibility() && button.scrollWidth > button.clientWidth + 1) add(cutOff, name(button));
    }
    const pen = document.createElement("canvas").getContext("2d")!;
    for (const select of document.querySelectorAll("select")) {
      if (!select.checkVisibility()) continue;
      const style = getComputedStyle(select);
      pen.font = style.font;
      const chosen = select.selectedOptions[0]?.text ?? "";
      const room = select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      if (pen.measureText(chosen).width > room + 1) add(cutOff, `<select> ${select.name} “${chosen.slice(0, 50)}”`);
    }

    // What is on top at the middle of each piece of text and each control, a screen at a time.
    const spots = [
      ...texts.map(({ el, range }) => ({ el, box: () => range.getClientRects()[0] })),
      ...[...document.querySelectorAll("a[href],button,input:not([type=hidden]),select,textarea,summary")]
        .filter((el) => el.checkVisibility({ visibilityProperty: true }) && !readOnlyAloud(el))
        .map((el) => ({ el, box: () => el.getClientRects()[0] })),
    ];
    const step = Math.floor(window.innerHeight * 0.7);
    const seen = new Set<number>();
    for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
      window.scrollTo(0, y);
      spots.forEach(({ el, box }, index) => {
        if (seen.has(index)) return;
        const at = box();
        if (!at) return;
        const [cx, cy] = [at.left + at.width / 2, at.top + at.height / 2];
        if (cx < 0 || cy < 0 || cx >= window.innerWidth || cy >= window.innerHeight) return;
        const outside = ancestors(el).some((box) => {
          const edge = box.getBoundingClientRect();
          return scrolls(box) && (cx < edge.left || cx > edge.right);
        });
        if (outside) return;
        seen.add(index);
        const top = document.elementFromPoint(cx, cy);
        if (top && top !== el && !el.contains(top) && !top.contains(el)) add(covered, `${name(el)} is under ${name(top)}`);
      });
    }
    window.scrollTo(0, 0);
    return { sideways, cutOff, covered };
  });
}

/**
 * Puts focus on an unseen marker before everything on the page, or after it all,
 * so the next Tab, or Shift+Tab, goes where a person's would. blur() alone leaves
 * Tab where it was. The marker is no Tab stop itself; stopWalk removes it.
 */
const startWalk = (page: Page, from: "top" | "end") =>
  page.evaluate((from) => {
    const start = document.createElement("span");
    start.tabIndex = -1;
    start.style.position = "fixed";
    document.body[from === "top" ? "prepend" : "append"](start);
    start.focus({ preventScroll: true });
    Object.assign(window, { walkStart: start, lastStop: null });
  }, from);
const stopWalk = (page: Page) => page.evaluate(() => (window as unknown as { walkStart: HTMLElement }).walkStart.remove());

/**
 * Presses Tab from the top of the page to its end, calling `atStop` wherever
 * focus lands, until it says it is done, focus leaves the page or something holds
 * it. Focus moves only by pressing Tab: a script can focus what a keyboard can't
 * reach.
 */
async function tabFromTop(page: Page, atStop: () => Promise<boolean>) {
  await startWalk(page, "top");
  // A date field is several stops, so this is far more than any page needs.
  const limit = await page.evaluate(() => document.querySelectorAll("*").length * 8);
  let held = 0;
  for (let press = 0; press < limit && held <= 8; press += 1) {
    await page.keyboard.press("Tab");
    const at = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body || el === document.documentElement) return "left";
      const same = el === (window as unknown as { lastStop: Element | null }).lastStop;
      Object.assign(window, { lastStop: el });
      return same ? "same" : "new";
    });
    if (at === "left") break;
    held = at === "same" ? held + 1 : 0;
    if (await atStop()) break;
  }
  await stopWalk(page);
}

/** For each of `fields`, whether pressing Tab from the top of the page reaches it. */
export async function reachedByTab(page: Page, fields: Locator[]): Promise<boolean[]> {
  const targets = await Promise.all(fields.map((field) => field.elementHandle()));
  await page.evaluate((tabTargets) => void Object.assign(window, { tabTargets }), targets);
  const reached = fields.map(() => false);
  await tabFromTop(page, async () => {
    const at = await page.evaluate(() => (window as unknown as { tabTargets: Element[] }).tabTargets.indexOf(document.activeElement!));
    if (at >= 0) reached[at] = true;
    return reached.every(Boolean);
  });
  return reached;
}

/**
 * Each box wider inside than out must be reached with Tab, and then scroll with
 * the arrow keys, from itself or a link in it.
 */
export async function scrollBoxProblems(page: Page): Promise<{ boxes: number; problems: string[] }> {
  const labels = await page.evaluate(() => {
    const scrollBoxes = [...document.body.querySelectorAll<HTMLElement>("*")].filter(
      (el) =>
        el.checkVisibility() &&
        !/^(TEXTAREA|SELECT|INPUT)$/.test(el.tagName) &&
        /auto|scroll/.test(getComputedStyle(el).overflowX) &&
        el.scrollWidth > el.clientWidth + 1,
    );
    Object.assign(window, { scrollBoxes });
    return scrollBoxes.map((el) => (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 50));
  });
  if (labels.length === 0) return { boxes: 0, problems: [] };

  const reached = new Set<number>();
  const scrolled = new Set<number>();
  await tabFromTop(page, async () => {
    const at = await page.evaluate(() => {
      const { scrollBoxes } = window as unknown as { scrollBoxes: HTMLElement[] };
      const el = document.activeElement!;
      const inside = scrollBoxes.flatMap((box, index) => (box.contains(el) ? [index] : []));
      // An arrow key moves the caret or the choice in a field, so only these scroll the box.
      return { inside, scrolls: scrollBoxes.includes(el as HTMLElement) || el.matches("a[href],button,summary") };
    });
    for (const index of at.inside) {
      reached.add(index);
      if (!at.scrolls || scrolled.has(index)) continue;
      await page.evaluate((i) => {
        (window as unknown as { scrollBoxes: HTMLElement[] }).scrollBoxes[i]!.scrollLeft = 0;
      }, index);
      for (let arrow = 0; arrow < 5 && !scrolled.has(index); arrow += 1) {
        await page.keyboard.press("ArrowRight");
        await page.waitForTimeout(100);
        const left = await page.evaluate((i) => (window as unknown as { scrollBoxes: HTMLElement[] }).scrollBoxes[i]!.scrollLeft, index);
        if (left > 0) scrolled.add(index);
      }
    }
    return scrolled.size === labels.length;
  });
  const problems = labels.flatMap((label, index) => {
    if (scrolled.has(index)) return [];
    return [reached.has(index) ? `the box “${label}” doesn't scroll with the arrow keys` : `Tab doesn't reach the box “${label}”`];
  });
  return { boxes: labels.length, problems };
}

// ---------------------------------------------------------------------------
// Keyboard
// ---------------------------------------------------------------------------

interface Stop {
  /** The stop focus is on; -1 for a scroll box Chromium itself makes a stop, null when focus left the page. */
  index: number | null;
  /** Focused, but nothing of it is on screen or on top. */
  hidden: boolean;
  /** Focused with no outline. Never a date or time field, whose picker button shows its own: see dateFieldProblems. */
  bare: boolean;
}

/** Lists the page's Tab stops, in the order they are read, and defines how the walk reads focus. */
async function listStops(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const focusable = [
      ...document.querySelectorAll<HTMLElement>("a[href],button,input:not([type=hidden]),select,textarea,summary,[tabindex]"),
    ].filter((el) => el.tabIndex >= 0 && !el.matches(":disabled") && el.checkVisibility({ visibilityProperty: true }));
    // A radio group is one stop, wherever in it focus lands.
    const stops: HTMLElement[][] = [];
    for (const el of focusable) {
      if (el instanceof HTMLInputElement && el.type === "radio") {
        const group = stops.find(([first]) => first instanceof HTMLInputElement && first.type === "radio" && first.name === el.name && first.form === el.form);
        if (group) {
          group.push(el);
          continue;
        }
      }
      stops.push([el]);
    }
    const label = (el: HTMLElement) =>
      `<${el.tagName.toLowerCase()}> “${(el.textContent?.trim() || (el as HTMLInputElement).name || el.getAttribute("aria-label") || "").replace(/\s+/g, " ").slice(0, 50)}”`;
    const read = () => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body || el === document.documentElement) return { index: null, hidden: false, bare: false };
      const index = stops.findIndex((stop) => stop.includes(el));
      const seen = [...el.getClientRects()].some((box) => {
        const left = Math.max(box.left, 0);
        const right = Math.min(box.right, window.innerWidth);
        const top = Math.max(box.top, 0);
        const bottom = Math.min(box.bottom, window.innerHeight);
        if (right <= left || bottom <= top) return false;
        return [0.5, 0.1, 0.9].some((part) => {
          const hit = document.elementFromPoint(left + (right - left) * part, top + (bottom - top) * 0.5);
          return hit !== null && (hit === el || el.contains(hit));
        });
      });
      const style = getComputedStyle(el);
      const bare = !el.matches('[type="date"],[type="time"]') && (style.outlineStyle === "none" || parseFloat(style.outlineWidth) < 1);
      return { index, hidden: !seen, bare };
    };
    Object.assign(window, { tabStops: stops, readFocus: read });
    return stops.map(([first]) => label(first!));
  });
}

const readFocus = (page: Page) => page.evaluate(() => (window as unknown as { readFocus: () => unknown }).readFocus()) as Promise<Stop>;
const focusStop = (page: Page, index: number) =>
  page.evaluate((i) => {
    const stop = (window as unknown as { tabStops: HTMLElement[][] }).tabStops[i]!;
    (stop.find((el) => (el as HTMLInputElement).checked) ?? stop[0]!).focus();
  }, index);

export interface KeyboardProblems {
  stops: number;
  forwards: string[];
  backwards: string[];
  hidden: string[];
  bare: string[];
}

/** Tabs from the top of the page to the last control, then from its end back to the first. */
export async function tabProblems(page: Page): Promise<KeyboardProblems> {
  const labels = await listStops(page);
  const result: KeyboardProblems = { stops: labels.length, forwards: [], backwards: [], hidden: [], bare: [] };
  if (labels.length === 0) return result;

  const walk = async (key: "Tab" | "Shift+Tab", problems: string[]) => {
    const step = key === "Tab" ? 1 : -1;
    const last = step === 1 ? labels.length - 1 : 0;
    const label = (index: number) => labels[index] ?? (step === 1 ? "the top of the page" : "the end of the page");
    // Before the first stop, or after the last: a key press has to reach that one too.
    let at = step === 1 ? -1 : labels.length;
    let held = 0;
    while (at !== last) {
      await page.keyboard.press(key);
      const now = await readFocus(page);
      if (now.index === null) {
        problems.push(`focus left the page after ${label(at)}`);
        return;
      }
      if (now.index === -1 || now.index === at) {
        // A date field is several stops; anything that holds focus longer than that is a trap.
        held += 1;
        if (held > 8) {
          problems.push(`focus is trapped at ${label(at)}`);
          return;
        }
        continue;
      }
      held = 0;
      if (now.index !== at + step) problems.push(`${label(at)} goes to ${label(now.index)}, not ${label(at + step)}`);
      if (problems.length > 20) return;
      if ((now.index - at) * step < 0) return;
      at = now.index;
      if (now.hidden && !result.hidden.includes(labels[at]!)) result.hidden.push(labels[at]!);
      if (now.bare && !result.bare.includes(labels[at]!)) result.bare.push(labels[at]!);
    }
  };
  await startWalk(page, "top");
  await walk("Tab", result.forwards);
  await stopWalk(page);
  await startWalk(page, "end");
  await walk("Shift+Tab", result.backwards);
  await stopWalk(page);
  return result;
}

/**
 * Presses Enter on every link, and Enter and Space on every button and
 * disclosure. The click each press makes is caught before the page sees it, so
 * nothing is followed, sent or opened: safe on every control, Publish included.
 * So it shows that the keys click the control, not what the app then does.
 */
export async function pressProblems(page: Page): Promise<string[]> {
  const labels = await listStops(page);
  await page.evaluate(() => {
    const catcher = (event: Event) => {
      (window as unknown as { clicked: EventTarget | null }).clicked = event.target;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    Object.assign(window, { clicked: null, catcher });
    window.addEventListener("click", catcher, true);
  });
  const problems: string[] = [];
  for (const [index, label] of labels.entries()) {
    const keys = label.startsWith("<a>") ? ["Enter"] : /^<(button|summary)>/.test(label) ? ["Enter", "Space"] : [];
    for (const key of keys) {
      await focusStop(page, index);
      await page.evaluate(() => Object.assign(window, { clicked: null }));
      await page.keyboard.press(key);
      const worked = await page.evaluate((i) => {
        const { clicked, tabStops } = window as unknown as { clicked: Node | null; tabStops: HTMLElement[][] };
        return clicked !== null && tabStops[i]!.some((el) => el.contains(clicked));
      }, index);
      if (!worked) problems.push(`${key} doesn't work ${label}`);
    }
  }
  await page.evaluate(() => {
    window.removeEventListener("click", (window as unknown as { catcher: EventListener }).catcher, true);
  });
  return problems;
}

/**
 * The outlines that a scroll box around the control, or the window's edge, cuts
 * off when the control has focus. Focus scrolls the control into view first, as Tab does.
 */
export async function cutOffOutlines(page: Page): Promise<string[]> {
  const labels = await listStops(page);
  const problems: string[] = [];
  for (const [index, label] of labels.entries()) {
    await focusStop(page, index);
    const cut = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      const style = getComputedStyle(el);
      // None on a date field's picker, which draws its own; tabProblems finds any other control without one.
      if (style.outlineStyle === "none") return [];
      const out = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
      const box = el.getBoundingClientRect();
      const outline = { left: box.left - out, right: box.right + out, top: box.top - out, bottom: box.bottom + out };
      const sides: string[] = [];
      if (outline.left < 0) sides.push("left");
      if (outline.right > document.documentElement.clientWidth) sides.push("right");
      for (let at = el.parentElement; at && at !== document.body; at = at.parentElement) {
        if (getComputedStyle(at).overflowX === "visible") continue;
        const edge = at.getBoundingClientRect();
        // Half a pixel, for rounding. Above and below are cut off too: such a box holds both ways.
        if (outline.left < edge.left - 0.5) sides.push("left");
        if (outline.right > edge.right + 0.5) sides.push("right");
        if (outline.top < edge.top - 0.5) sides.push("top");
        if (outline.bottom > edge.bottom + 0.5) sides.push("bottom");
      }
      return [...new Set(sides)];
    });
    if (cut.length > 0) problems.push(`${label}: ${cut.join(", ")}`);
  }
  return problems;
}

// ---------------------------------------------------------------------------
// Date and time fields
// ---------------------------------------------------------------------------

/** How much of the page around the field each picture takes in, for its outline. */
const AROUND = 8;

export interface DateFieldProblems {
  field: string[];
  picker: string[];
}

/**
 * Tabs through a date or time field's parts to its picker button (reachedByTab
 * shows that Tab gets to the field at all),
 * comparing pictures of it. The browser draws the parts itself, out of reach of
 * the page's own scripts, so only the picture shows what a person sees.
 * `tools` is a blank page that reads the pictures.
 */
export async function dateFieldProblems(page: Page, tools: Page, field: Locator, picture: (part: string) => string): Promise<DateFieldProblems> {
  const problems: DateFieldProblems = { field: [], picker: [] };
  await field.evaluate((el) => {
    el.scrollIntoView({ block: "center", inline: "nearest" });
    (document.activeElement as HTMLElement | null)?.blur();
  });
  const scroll = await page.evaluate(() => [window.scrollX, window.scrollY] as const);
  const take = async (path?: string) => {
    await page.evaluate(([x, y]) => window.scrollTo(x, y), scroll);
    const box = (await field.boundingBox())!;
    const clip = {
      x: Math.floor(box.x) - AROUND,
      y: Math.floor(box.y) - AROUND,
      width: Math.ceil(box.width) + AROUND * 2,
      height: Math.ceil(box.height) + AROUND * 2,
    };
    return (await page.screenshot({ clip, path })).toString("base64");
  };
  const focused = () => field.evaluate((el) => el === document.activeElement);

  const before = await take();
  // Away and back, so focus arrives by the keyboard.
  await field.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  if (!(await focused())) {
    problems.field.push("Tab doesn't reach the field");
    problems.picker.push("Tab doesn't reach the field");
    return problems;
  }
  const parts: string[] = [];
  while ((await focused()) && parts.length < 8) {
    parts.push(await take(parts.length === 0 ? picture("field") : undefined));
    await page.keyboard.press("Tab");
  }
  if (parts.length === 8) problems.field.push("Tab doesn't leave the field");
  // Back onto its last part, the picker button, for its picture.
  await page.keyboard.press("Shift+Tab");
  if (await focused()) await take(picture("picker"));

  const measured = await tools.evaluate(
    async ({ before, first, previous, last, around }) => {
      const pixels = async (data: string) => {
        const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const context = canvas.getContext("2d")!;
        context.drawImage(bitmap, 0, 0);
        return context.getImageData(0, 0, bitmap.width, bitmap.height);
      };
      const light = (image: ImageData, x: number, y: number) => {
        const at = (y * image.width + x) * 4;
        const [r, g, b] = [0, 1, 2].map((i) => {
          const value = image.data[at + i]! / 255;
          return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
      };
      /** Whether a pixel changed by at least 3:1, the contrast WCAG 2.2 asks of a focus indicator. */
      const changed = (a: ImageData, b: ImageData, x: number, y: number) => {
        const [one, two] = [light(a, x, y), light(b, x, y)];
        return (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05) >= 3;
      };
      const [a, b, c, d] = await Promise.all([before, first, previous, last].map(pixels)) as [ImageData, ImageData, ImageData, ImageData];
      const { width, height } = a;

      // The share of each side of the field with a changed pixel in the band outside it.
      const share = (length: number, hit: (along: number, out: number) => boolean) => {
        let count = 0;
        for (let along = around; along < length - around; along += 1) {
          for (let out = 0; out < around; out += 1) {
            if (hit(along, out)) {
              count += 1;
              break;
            }
          }
        }
        return count / (length - around * 2);
      };
      const sides = {
        top: share(width, (x, y) => changed(a, b, x, y)),
        bottom: share(width, (x, y) => changed(a, b, x, height - 1 - y)),
        left: share(height, (y, x) => changed(a, b, x, y)),
        right: share(height, (y, x) => changed(a, b, width - 1 - x, y)),
      };
      // The picker button is at the right-hand end, inside the border and padding.
      let picker = 0;
      for (let y = around + 3; y < height - around - 3; y += 1) {
        for (let x = width - around - 46; x < width - around - 3; x += 1) if (changed(c, d, x, y)) picker += 1;
      }
      return { sides, picker };
    },
    { before, first: parts[0]!, previous: parts.at(-2) ?? before, last: parts.at(-1)!, around: AROUND },
  );

  for (const [side, part] of Object.entries(measured.sides)) {
    if (part < 0.9) problems.field.push(`the outline shows on ${Math.round(part * 100)}% of its ${side} side`);
  }
  // Month, day and year, or hour, minute and AM/PM; then the picker button.
  if (parts.length !== 4) problems.picker.push(`the field has ${parts.length} Tab stops, not 4 with its picker button last`);
  if (measured.picker < 40) problems.picker.push(`only ${measured.picker} pixels change by 3:1 or more around the picker button`);
  return problems;
}
