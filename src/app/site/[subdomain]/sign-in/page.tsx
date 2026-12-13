import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { safeNext } from "@/lib/routing/next-path";
import { publicSite } from "../load";
import { FirmContact } from "../owner-area-frame";
import { noAccessMessage, suspendedMessage } from "../owner-copy";
import { OwnerSignInForm } from "../owner-forms";
import { currentVisitor } from "../owner-session";

export const metadata: Metadata = { title: "Sign in to the Owner Area" };

type Props = {
  params: Promise<{ subdomain: string }>;
  searchParams: Promise<{ next?: string; accepted?: string; refused?: string }>;
};

/** Owner Area sign-in, on the Association's own address (D-065, D-119). */
export default async function OwnerSignIn({ params, searchParams }: Props) {
  const { subdomain } = await params;
  const { next: rawNext, accepted, refused } = await searchParams;
  const site = await publicSite(subdomain);
  const next = safeNext(rawNext);
  if ((await currentVisitor(site.associationId)).kind === "owner") redirect(next ?? "/owner-area");

  return (
    <main className="mx-auto max-w-3xl px-6 py-10">
      <h1 className="mb-6 text-3xl font-semibold">Sign in to the Owner Area</h1>
      {accepted && (
        <p role="status" className="mb-6 max-w-prose rounded-md border-2 border-primary p-4">
          Your login is ready. Sign in with the e-mail address your invitation went to and the password you chose.
        </p>
      )}
      {refused && (
        <p role="alert" className="mb-6 max-w-prose rounded-md border-2 border-problem bg-problem-background p-4 font-semibold text-problem">
          {refused === "suspended" ? suspendedMessage(site) : noAccessMessage(site)}
        </p>
      )}
      <p className="mb-6 max-w-prose">
        The Owner Area holds {site.displayName}&apos;s official documents for {site.words.parcelOwners}.
      </p>
      <OwnerSignInForm subdomain={subdomain} next={next} />
      <p className="mt-8 max-w-prose">
        Own a {site.words.parcel} here and have no login? <Link href="/access-request">Ask for Owner Area access</Link>.
      </p>
      <p className="mt-2 max-w-prose">
        Forgotten your password? Contact <FirmContact site={site} />.
      </p>
    </main>
  );
}
