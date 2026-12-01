import type { Metadata } from "next";

import { publicSite } from "../load";

export const metadata: Metadata = { title: "Notices" };

/** The Notices Page (D-081). Notices themselves arrive with the Notices tickets. */
export default async function NoticesPage({ params }: { params: Promise<{ subdomain: string }> }) {
  await publicSite((await params).subdomain);
  return (
    <main className="mx-auto max-w-3xl px-6 py-10">
      <h1 className="text-4xl font-semibold">Notices</h1>

      <section aria-labelledby="upcoming-heading" className="mt-8">
        <h2 id="upcoming-heading" className="text-2xl font-semibold">
          Upcoming
        </h2>
        <p className="mt-2">No upcoming meetings have been noticed.</p>
      </section>

      <section aria-labelledby="past-heading" className="mt-8">
        <h2 id="past-heading" className="text-2xl font-semibold">
          Past notices
        </h2>
        <p className="mt-2">No past notices.</p>
      </section>
    </main>
  );
}
