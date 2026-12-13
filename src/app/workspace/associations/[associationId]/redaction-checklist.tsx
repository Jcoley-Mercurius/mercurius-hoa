"use client";

import { useId } from "react";

import { redactionChecklistFor, redactionChecklistLaw } from "@/lib/association-documents";
import type { GoverningChapter } from "@/server/associations/governing-chapter";
import type { FormState } from "./act";
import { typed } from "./rounded-action";

/**
 * The chapter's redaction checklist (D-088, D-268): the (5)(g) list for Chapter
 * 720, the (c)5 list for a condominium. Ticked again after a problem. One
 * confirmation covers whatever the form publishes.
 */
export function RedactionChecklist({
  state,
  chapter,
  batch = false,
}: {
  state: FormState;
  chapter: GoverningChapter;
  batch?: boolean;
}) {
  const ticked = new Set(typed(state, "redactionConfirmed", null).split("\n"));
  const law = redactionChecklistLaw(chapter);
  // Unique, since a page may hold one checklist per document.
  const hintId = useId();
  return (
    <fieldset className="mb-6" aria-describedby={hintId}>
      <legend className="text-lg font-semibold">{law.name}</legend>
      <p id={hintId} className="mt-1 max-w-prose text-muted-foreground">
        Owners may not see these records ({law.restricted}), so they must not be posted ({law.notPosted}). Tick each one
        when you have checked {batch ? "the posted copy of every ticked document" : "the posted copy"} and it contains
        none of it, or it is redacted. Your confirmation is recorded with the Publish
        {batch ? " of each document" : ""}.
      </p>
      <ul className="mt-3 space-y-2">
        {redactionChecklistFor(chapter).map((item) => (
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
