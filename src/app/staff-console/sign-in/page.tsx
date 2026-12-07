import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { safeNext } from "@/lib/routing/next-path";
import { StaffSignInForm } from "../forms";
import { PageFrame } from "../page-frame";
import { currentStaff } from "../session";

export const metadata: Metadata = { title: "Sign in" };

type Props = { searchParams: Promise<{ next?: string }> };

/** Staff sign in with their Mercurius address, password and authenticator (D-126). */
export default async function SignIn({ searchParams }: Props) {
  const next = safeNext((await searchParams).next);
  const staff = await currentStaff();
  if (staff?.twoFactorEnabled) redirect(next ?? "/");
  return (
    <PageFrame title="Sign in">
      <p className="mb-6 max-w-prose">
        For Mercurius Staff only. Managers sign in to the Workspace; parcel owners sign in on their association&apos;s
        website.
      </p>
      <StaffSignInForm next={next} />
      <p className="mt-6 max-w-prose text-muted-foreground">
        Lost your authenticator app? Ask another staff member to reset it.
      </p>
    </PageFrame>
  );
}
