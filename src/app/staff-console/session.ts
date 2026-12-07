import "server-only";

import { redirect } from "next/navigation";
import { cache } from "react";

import { currentRequest } from "@/server/people/runtime";
import { staffServices } from "@/server/staff-console/runtime";
import { signedInStaff, type SignedInStaff } from "@/server/staff-console/services";

/** Who is signed in to the Staff Console on this request, if anyone. Read once per request. */
export const currentStaff = cache(async (): Promise<SignedInStaff | null> => {
  const request = await currentRequest();
  return signedInStaff(staffServices(), request.headers);
});

/**
 * A signed-in staff member who has enrolled their authenticator. Anyone else is
 * sent to sign in, or to enrol: the Staff Console shows nothing else until they do (D-126).
 */
export async function requireStaff(): Promise<SignedInStaff> {
  const staff = await currentStaff();
  if (!staff) redirect("/sign-in");
  if (!staff.twoFactorEnabled) redirect("/two-factor/set-up");
  return staff;
}
