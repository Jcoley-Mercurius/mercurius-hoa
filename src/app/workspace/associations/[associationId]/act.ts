import "server-only";

import { CommandRefused, type Actor } from "@/server/commands/command";
import { requireManagerOf } from "../../session";

/** What a Workspace form shows after its action: a problem, or that it saved. */
export interface FormState {
  problem: string | null;
  saved?: string;
  /** What was typed, to put back after a problem. */
  values?: Record<string, string>;
}

/** The signed-in Manager of this Association, as a command actor. */
export async function managerActor(associationId: string): Promise<Actor> {
  const { person } = await requireManagerOf(associationId);
  return { kind: "manager", id: person.id, name: person.name };
}

/** Runs a command for a form: a refusal becomes the form's problem, anything else is thrown. */
export async function attempt(work: () => Promise<unknown>, values?: Record<string, string>): Promise<FormState | null> {
  try {
    await work();
    return null;
  } catch (error) {
    if (error instanceof CommandRefused) return { problem: error.message, values };
    throw error;
  }
}

/** A form's fields as typed, to put back after a problem. */
export function typedValues(form: FormData): Record<string, string> {
  return Object.fromEntries(
    [...form.entries()].filter(([key]) => !key.startsWith("$")).map(([key, value]) => [key, String(value)]),
  );
}
