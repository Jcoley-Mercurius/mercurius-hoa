"use client";

import { useId } from "react";

import { REDACTION_CHECKLIST } from "@/lib/association-documents";
import type { FormState } from "./act";
import { typed } from "./rounded-action";

/** The (5)(g) checklist (D-088), ticked again after a problem. One confirmation covers whatever the form publishes. */
export function RedactionChecklist({ state, batch = false }: { state: FormState; batch?: boolean }) {
  const ticked = new Set(typed(state, "redactionConfirmed", null).split("\n"));
  // Unique, since a page may hold one checklist per document.
  const hintId = useId();
  return (
    <fieldset className="mb-6" aria-describedby={hintId}>
      <legend className="text-lg font-semibold">The (5)(g) checklist</legend>
      <p id={hintId} className="mt-1 max-w-prose text-muted-foreground">
        Owners may not see these records (§ 720.303(5)(g)), so they must not be posted (§ 720.303(4)(b)4). Tick each one
        when you have checked {batch ? "the posted copy of every ticked document" : "the posted copy"} and it contains
        none of it, or it is redacted. Your confirmation is recorded with the Publish
        {batch ? " of each document" : ""}.
      </p>
      <ul className="mt-3 space-y-2">
        {REDACTION_CHECKLIST.map((item) => (
          <li key={item}>
            <label className="flex items-start gap-3">
              <input
                type="checkbox"
                name="redactionConfirmed"
                value={item}
                defaultChecked={ticked.has(item)}
                className="mt-1 size-6 shrink-0 accent-primary"
              />
              <span>{item}</span>
            </label>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}

