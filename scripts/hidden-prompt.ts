import type { Readable, Writable } from "node:stream";

/** The parts of a terminal's input these prompts use. */
export type TerminalInput = Readable & { isTTY?: boolean; setRawMode(on: boolean): unknown };

/** What a terminal sends for a bracketed paste's edges, arrow keys and the like. */
const ESCAPE_SEQUENCE = /\x1b(?:\[[0-9;?]*[ -/]*[@-~]|O[ -~])/g;

/**
 * Asks for secrets in a terminal without ever showing them. The terminal stops
 * echoing when this is made, before any prompt is on screen, and stays that way
 * between prompts: turning echo off only after printing a prompt leaves a moment
 * in which a paste is shown (#216). What arrives between prompts is thrown away.
 * `close` turns echo back on. Ctrl-C works throughout.
 *
 * What is typed before the script itself starts can still be shown, so an
 * operator waits for the prompt.
 */
export class HiddenPrompts {
  private asking: { value: string; resolve(value: string): void; reject(error: Error): void } | null = null;

  constructor(
    private readonly input: TerminalInput,
    private readonly output: Writable,
    /** Ctrl-C or Ctrl-D while no prompt is open. */
    private readonly stopped: () => void,
  ) {
    if (!input.isTTY) throw new Error("Run this in a terminal: it asks for secrets without showing them.");
    input.setRawMode(true);
    input.setEncoding("utf8");
    input.on("data", this.read);
    input.resume();
  }

  ask(prompt: string): Promise<string> {
    return new Promise((resolve, reject) => {
      this.asking = { value: "", resolve, reject };
      this.output.write(`${prompt} `);
    });
  }

  close(): void {
    this.input.off("data", this.read);
    this.input.pause();
    this.input.setRawMode(false);
  }

  private readonly read = (chunk: string): void => {
    for (const ch of chunk) {
      const stop = ch === "\u0003" || ch === "\u0004";
      const asking = this.asking;
      if (!asking) {
        if (stop) return this.stopped();
        continue;
      }
      if (stop || ch === "\r" || ch === "\n") {
        // The rest of this chunk belongs to no prompt.
        this.asking = null;
        this.output.write("\n");
        if (stop) asking.reject(new Error("Stopped: nothing was written."));
        else asking.resolve(asking.value.replace(ESCAPE_SEQUENCE, "").replace(/[\x00-\x1f]/g, ""));
        return;
      }
      if (ch === "\u007f" || ch === "\b") asking.value = asking.value.slice(0, -1);
      else asking.value += ch;
    }
  };
}
