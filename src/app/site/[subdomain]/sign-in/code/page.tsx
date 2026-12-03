import type { Metadata } from "next";

import { safeNext } from "@/lib/routing/next-path";
import { publicSite } from "../../load";
import { OwnerSecondFactorForm } from "../../owner-forms";

export const metadata: Metadata = { title: "Enter your code" };

type Props = { params: Promise<{ subdomain: string }>; searchParams: Promise<{ next?: string }> };

/** The second step for a login that has an authenticator; optional for Parcel Owners (D-126). */
export default async function OwnerSecondFactor({ params, searchParams }: Props) {
  const { subdomain } = await params;
  await publicSite(subdomain);
  const next = safeNext((await searchParams).next);
  return (
    <main className="mx-auto max-w-3xl px-6 py-10">
      <h1 className="mb-6 text-3xl font-semibold">Enter your code</h1>
      <OwnerSecondFactorForm subdomain={subdomain} next={next} />
    </main>
  );
}
