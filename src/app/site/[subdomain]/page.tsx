import Link from "next/link";

import { meetingName, meetingWhen } from "@/lib/meetings";
import { publicNotices, publicSite } from "./load";

/** The fixed-template homepage (D-066), with the Owner Area sign-in and the Access Request link. */
export default async function Homepage({ params }: { params: Promise<{ subdomain: string }> }) {
  const site = await publicSite((await params).subdomain);
  const { next } = await publicNotices(site);
  const { firm } = site;
  return (
    <main className="mx-auto max-w-3xl px-6 py-10">
      <h1 className="text-4xl font-semibold">{site.displayName}</h1>
      {site.photo && (
        // A plain <img>: the photo is served by this site's own route, which checks it is live.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={`/photo/${site.photo.fileId}`}
          alt={site.photo.altText}
          className="mt-6 aspect-[16/9] w-full rounded-lg object-cover"
        />
      )}
      {site.description && <p className="mt-4 max-w-prose text-lg">{site.description}</p>}

      <section aria-labelledby="notices-heading" className="mt-10 rounded-lg border-2 border-primary p-6">
        <h2 id="notices-heading" className="text-2xl font-semibold">
          Meeting notices
        </h2>
        {next ? (
          <div className="mt-2">
            <h3 className="text-lg font-semibold">Next meeting</h3>
            <p className="mt-1 text-lg">
              {meetingName(next)}: {meetingWhen(next)}
            </p>
            <p className="whitespace-pre-line">{next.place}</p>
          </div>
        ) : (
          <p className="mt-2">No upcoming meetings have been noticed.</p>
        )}
        <Link
          href="/notices"
          className="mt-4 inline-block rounded-md bg-primary px-5 py-3 text-lg font-semibold text-primary-foreground no-underline"
        >
          Notices
        </Link>
      </section>

      <section aria-labelledby="owner-area-heading" className="mt-10">
        <h2 id="owner-area-heading" className="text-2xl font-semibold">
          Owner Area
        </h2>
        <p className="mt-2 max-w-prose">The Association&apos;s official documents, for Parcel Owners.</p>
        <Link href="/sign-in" className="mt-3 inline-block text-lg font-semibold">
          Sign in to the Owner Area
        </Link>
        <p className="mt-3 max-w-prose">
          Own a Parcel here and have no login? <Link href="/access-request">Ask for Owner Area access</Link>.
        </p>
      </section>

      <section aria-labelledby="management-heading" className="mt-10">
        <h2 id="management-heading" className="text-2xl font-semibold">
          Management
        </h2>
        <address className="mt-2 not-italic">
          <p className="font-semibold">{firm.name}</p>
          {firm.address && <p className="whitespace-pre-line">{firm.address}</p>}
          {firm.phone && (
            <p>
              Telephone: <a href={`tel:${firm.phone.replace(/[^\d+]/g, "")}`}>{firm.phone}</a>
            </p>
          )}
          {firm.email && (
            <p>
              E-mail: <a href={`mailto:${firm.email}`}>{firm.email}</a>
            </p>
          )}
        </address>
      </section>
    </main>
  );
}
