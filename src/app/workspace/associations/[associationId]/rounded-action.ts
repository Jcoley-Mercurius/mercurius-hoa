"use client";

import { useActionState } from "react";

import type { FormState } from "./act";

/**
 * Shared by the Workspace's client forms. Every input is uncontrolled: after a
 * problem each takes back what was typed, otherwise the saved value.
 */

export const EMPTY: FormState = { problem: null };

/** What a field shows: what was typed, after a problem; otherwise the saved value. */
export function typed(state: FormState, name: string, saved: string | null | undefined): string {
  return state.values?.[name] ?? saved ?? "";
}

/**
 * useActionState, plus a round that changes after every action. React resets a
 * form after its action, and a reset puts each select or radio back to the
 * option that was its default when it mounted, not to what was typed. Fields
 * keyed on the round mount again with what was typed (after a problem) or saved
 * (after a save), so a choice that shows or hides other fields survives a problem.
 */
export function useRoundedAction(action: (previous: FormState, form: FormData) => Promise<FormState>) {
  // The round travels in the action's own state, so the fields remount in the
  // same render that brings what was typed, never with the state before it.
  return useActionState(
    async (previous: FormState & { round: number }, form: FormData) => ({
      ...(await action(previous, form)),
      round: previous.round + 1,
    }),
    { ...EMPTY, round: 0 },
  );
}
