import { PassThrough } from "node:stream";

import { describe, expect, it, vi } from "vitest";

import { HiddenPrompts, type TerminalInput } from "../../scripts/hidden-prompt";

/** A terminal that echoes what it is sent unless raw mode is on, as a real one does. */
function terminal() {
  const screen: string[] = [];
  let raw = false;
  const input = Object.assign(new PassThrough(), {
    isTTY: true,
    setRawMode: (on: boolean) => {
      raw = on;
    },
  }) as TerminalInput & PassThrough;
  const type = (text: string) => {
    if (!raw) screen.push(text);
    input.write(text);
  };
  const output = new PassThrough();
  /** Runs the moment a prompt is written, before anything else can. */
  let onPrompt = () => {};
  output.write = ((text: string) => {
    screen.push(text);
    if (text.includes("(hidden)")) onPrompt();
    return true;
  }) as typeof output.write;
  return { input, output, type, shown: () => screen.join(""), whenPrompted: (then: () => void) => (onPrompt = then) };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

describe("hidden prompts (#216)", () => {
  it("never shows a secret pasted the instant its prompt appears", async () => {
    const t = terminal();
    const prompts = new HiddenPrompts(t.input, t.output, vi.fn());
    t.whenPrompted(() => t.type("s3cret\r"));
    expect(await prompts.ask("Password (hidden):")).toBe("s3cret");
    expect(t.shown()).toBe("Password (hidden): \n");
  });

  it("shows nothing typed between prompts, and doesn't take it as the next answer", async () => {
    const t = terminal();
    const prompts = new HiddenPrompts(t.input, t.output, vi.fn());
    const first = prompts.ask("One (hidden):");
    t.type("first\rleft over\r");
    expect(await first).toBe("first");
    t.type("early\r");
    await settle();
    const second = prompts.ask("Two (hidden):");
    t.type("second\r");
    expect(await second).toBe("second");
    expect(t.shown()).toBe("One (hidden): \nTwo (hidden): \n");
  });

  it("drops paste markers and arrow keys, even split between reads, and applies backspace", async () => {
    const t = terminal();
    const prompts = new HiddenPrompts(t.input, t.output, vi.fn());
    const answer = prompts.ask("Password (hidden):");
    for (const part of ["\x1b[2", "00~pass", "wordx\u007f", "\x1b[201", "~\x1b[A", "\r"]) {
      t.type(part);
      await settle();
    }
    expect(await answer).toBe("password");
  });

  it("stops on Ctrl-C, in a prompt and between prompts", async () => {
    const t = terminal();
    const stopped = vi.fn();
    const prompts = new HiddenPrompts(t.input, t.output, stopped);
    const answer = prompts.ask("Password (hidden):");
    t.type("half\u0003");
    await expect(answer).rejects.toThrow("Stopped: nothing was written.");
    expect(stopped).not.toHaveBeenCalled();
    t.type("\u0003");
    await settle();
    expect(stopped).toHaveBeenCalledOnce();
  });

  it("turns echo back on when closed, and refuses anything but a terminal", () => {
    const t = terminal();
    new HiddenPrompts(t.input, t.output, vi.fn()).close();
    t.type("visible");
    expect(t.shown()).toBe("visible");
    expect(() => new HiddenPrompts(Object.assign(t.input, { isTTY: false }), t.output, vi.fn())).toThrow("Run this in a terminal");
  });
});
