import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { StaffEnrolPasswordForm } from "../../forms";
import { PageFrame } from "../../page-frame";
import { currentStaff } from "../../session";

export const metadata: Metadata = { title: "Set up your authenticator app" };

/**
 * Where a signed-in staff member without an authenticator is sent until they
 * enrol one: at their first sign-in, and after another staff member resets it (D-126).
 */
export default async function SetUpTwoFactor() {
  const staff = await currentStaff();
  if (!staff) redirect("/sign-in");
  if (staff.twoFactorEnabled) redirect("/");
  return (
    <PageFrame title="Set up your authenticator app">
      <p className="mb-6 max-w-prose">
        {staff.name}, Mercurius Staff need an authenticator app before they can use the Staff Console.
      </p>
      <StaffEnrolPasswordForm />
    </PageFrame>
  );
}
