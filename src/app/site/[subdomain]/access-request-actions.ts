"use server";

import { notFound, redirect } from "next/navigation";

import { HUMAN_CHECK_FIELD } from "@/lib/human-check";
import { getDatabase } from "@/server/db/database";
import { requestAccessOnline } from "@/server/owner-area/access-requests";
import { currentRequest, ownerAreaServices } from "@/server/people/runtime";
import { defaultHumanCheck } from "@/server/site/human-check";
import { loadPublicSite, type PublicSite } from "@/server/site/public-site";

/** What the Access Request form shows after its action. */
export interface AccessRequestFormState {
  problem: string | null;
  /** Whether the problem is the human check, so the form points to the Management Firm (D-165). */
  humanCheckFailed?: boolean;
  /** What was typed, to put back after a problem. */
  values?: Record<string, string>;
  /** Changes after every action, so the fields and the check start again. */
  round: number;
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "");

/** "Bayline Community Management at (239) 555-0142 or office@bayline.example.com" */
function firmContact({ firm }: PublicSite): string {
  return [firm.name, [firm.phone, firm.email].filter(Boolean).join(" or ")].filter(Boolean).join(" at ");
}

/** The public form's submission (D-057): checked, then the human check, then recorded. */
export async function requestAccessAction(
  subdomain: string,
  previous: AccessRequestFormState,
  form: FormData,
): Promise<AccessRequestFormState> {
  const site = await loadPublicSite(getDatabase(), subdomain);
  if (!site) notFound();
  const statement = form.get("statement");
  const values = {
    name: text(form, "name"),
    propertyAddress: text(form, "propertyAddress"),
    email: text(form, "email"),
    telephone: text(form, "telephone"),
    ...(typeof statement === "string" && { statement: "on" }),
  };
  const outcome = await requestAccessOnline(ownerAreaServices(), defaultHumanCheck(), await currentRequest(), site.associationId, {
    ...values,
    statement: typeof statement === "string" ? statement : null,
    token: text(form, HUMAN_CHECK_FIELD),
    words: site.words,
  });
  const round = previous.round + 1;
  switch (outcome.kind) {
    case "sent":
      redirect("/access-request?sent=1");
    case "human-check-failed":
      return {
        problem: `We couldn't complete the check that you're a person, so your request wasn't sent. Try the check again. Can't complete it? Contact ${firmContact(site)} instead.`,
        humanCheckFailed: true,
        values,
        round,
      };
    case "refused":
      return { problem: outcome.message, values, round };
  }
}
