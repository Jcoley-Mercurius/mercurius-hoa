"use server";

import { redirect } from "next/navigation";

import { resetDemoAsManager } from "@/server/demo/reset";
import { getFileStore } from "@/server/files/runtime";
import { peopleServices } from "@/server/people/runtime";
import { attempt, managerActor, type FormState } from "./act";

/**
 * A Manager of a demo resets it (D-157): a fresh copy of the seed takes over its
 * address and its Managers, and this one is archived. They land on the fresh copy.
 */
export async function resetDemoAction(associationId: string, _previous: FormState, form: FormData): Promise<FormState> {
  if (form.get("confirm") !== "yes") return { problem: "Tick the box to confirm the reset." };
  const actor = await managerActor(associationId);
  const { database, clock } = peopleServices();
  let fresh = "";
  const problem = await attempt(async () => {
    ({ associationId: fresh } = await resetDemoAsManager({ database, clock, files: getFileStore() }, actor, associationId));
  });
  if (problem) return problem;
  redirect(`/associations/${fresh}/record#demo-heading`);
}
