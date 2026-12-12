import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { safeNext } from "@/lib/routing/next-path";
import { StaffSignInForm } from "../forms";
import { PageFrame } from "../page-frame";
import { currentStaff } from "../session";

export const metadata: Metadata = { title: "Sign in" };

type Props = { searchParams: Promise<{ next?: string; reset?: string; invited?: string }> };

/** Staff sign in with their Mercurius address, password and authenticator (D-126). */
export default async function SignIn({ searchParams }: Props) {
  const { next: rawNext, reset, invited } = await searchParams;
  const next = safeNext(rawNext);
  const staff = await currentStaff();
  if (staff?.twoFactorEnabled) redirect(next ?? "/");
  return (
    <PageFrame title="Sign in">
      {reset && (
        <p role="status" className="mb-6 rounded-md border-2 border-primary p-4">
          Your password has been changed. Sign in with it now, then enter the code from your authenticator app.
        </p>
      )}
      {invited && (
        <p role="status" className="mb-6 rounded-md border-2 border-primary p-4">
          Your password is set. Sign in with it now, then set up your authenticator app.
        </p>
      )}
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
