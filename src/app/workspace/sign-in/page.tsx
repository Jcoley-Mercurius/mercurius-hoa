import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { SignInForm } from "../forms";
import { PageFrame } from "../page-frame";
import { safeNext } from "@/lib/routing/next-path";
import { currentPerson } from "../session";

export const metadata: Metadata = { title: "Sign in" };

type Props = { searchParams: Promise<{ next?: string; reset?: string }> };

export default async function SignIn({ searchParams }: Props) {
  const { next: rawNext, reset } = await searchParams;
  const next = safeNext(rawNext);
  const person = await currentPerson();
  if (person?.twoFactorEnabled) redirect(next ?? "/");

  return (
    <PageFrame title="Sign in">
      {reset && (
        <p role="status" className="mb-6 rounded-md border-2 border-primary p-4">
          Your password has been changed. Sign in with it now.
        </p>
      )}
      <SignInForm next={next} />
    </PageFrame>
  );
}
