import type { Metadata } from "next";

import { publicNotices, publicSite } from "../load";
import { PublicNoticeArticle } from "../notice";

export const metadata: Metadata = { title: "Notices" };

/**
 * The Notices Page (D-081): "Upcoming", withdrawn Notices included until the
 * meeting date, and "Past notices" for 12 months after the meeting.
 */
export default async function NoticesPage({ params }: { params: Promise<{ subdomain: string }> }) {
  const site = await publicSite((await params).subdomain);
  const { upcoming, past } = await publicNotices(site);
  return (
    <main className="mx-auto max-w-3xl px-6 py-10">
      <h1 className="text-4xl font-semibold">Notices</h1>

      <section aria-labelledby="upcoming-heading" className="mt-8">
        <h2 id="upcoming-heading" className="text-2xl font-semibold">
          Upcoming
        </h2>
        {upcoming.length === 0 ? (
          <p className="mt-2">No upcoming meetings have been noticed.</p>
        ) : (
          upcoming.map((notice) => <PublicNoticeArticle key={notice.noticeId} notice={notice} timeZone={site.timeZone} words={site.words} />)
        )}
      </section>

      <section aria-labelledby="past-heading" className="mt-12">
        <h2 id="past-heading" className="text-2xl font-semibold">
          Past notices
        </h2>
        {past.length === 0 ? (
          <p className="mt-2">No past notices.</p>
        ) : (
          past.map((notice) => <PublicNoticeArticle key={notice.noticeId} notice={notice} timeZone={site.timeZone} words={site.words} />)
        )}
      </section>
    </main>
  );
}
