import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { EnrolPasswordForm } from "../../forms";
import { PageFrame } from "../../page-frame";
import { currentPerson } from "../../session";

export const metadata: Metadata = { title: "Set up your authenticator app" };

/** Where a signed-in Manager without an authenticator is sent until they enrol one (D-126). */
export default async function SetUpTwoFactor() {
  const person = await currentPerson();
  if (!person) redirect("/sign-in");
  if (person.twoFactorEnabled) redirect("/");
  return (
    <PageFrame title="Set up your authenticator app">
      <p className="mb-6 max-w-prose">
        {person.name}, Managers need an authenticator app before they can use the Workspace.
      </p>
      <EnrolPasswordForm />
    </PageFrame>
  );
}
