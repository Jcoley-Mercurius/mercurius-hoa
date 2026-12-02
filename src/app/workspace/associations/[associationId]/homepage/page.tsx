import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getAssociationRecord } from "@/server/associations/queries";
import { siteOrigin } from "@/server/env";
import { peopleServices } from "@/server/people/runtime";
import { requireManagerOf } from "../../../session";
import { HomepageForm, PhotoForm } from "../record-forms";

type Props = { params: Promise<{ associationId: string }> };

export const metadata: Metadata = { title: "Homepage" };

/** The homepage's fixed fields (D-066). Saved changes show on the Public Site at once. */
export default async function HomepagePage({ params }: Props) {
  const { associationId } = await params;
  await requireManagerOf(associationId);
  const record = await getAssociationRecord(peopleServices().database, associationId);
  if (!record) notFound();

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <h1 className="text-3xl font-semibold">Homepage</h1>
      <p className="mt-4 max-w-prose">
        The homepage is a fixed template. You fill in these fields, the app adds the Notices link and the next meeting,
        and nothing else goes on it.
      </p>
      <p className="mt-4 max-w-prose rounded-md border-2 border-border p-4">
        {record.siteStatus === "live" ? (
          <>
            The site is live, so saved changes show straight away.{" "}
            <a href={siteOrigin(record.subdomain)} target="_blank" rel="noopener">
              View the homepage<span className="sr-only"> (opens in a new tab)</span>
            </a>
          </>
        ) : record.siteStatus === "offline" ? (
          "The site is offline, so the homepage isn't public. Saved changes will show when it is live again."
        ) : (
          "The site hasn't launched yet, so the homepage isn't public. It can launch once it has a name and the Management Firm's name with a telephone or e-mail."
        )}
      </p>

      <section aria-labelledby="fields-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="fields-heading" className="mb-4 text-2xl font-semibold">
          Name, description and Management Firm
        </h2>
        <HomepageForm
          associationId={associationId}
          homepage={{
            displayName: record.displayName,
            homepageDescription: record.homepageDescription,
            firmName: record.firmName,
            firmAddress: record.firmAddress,
            firmPhone: record.firmPhone,
            firmEmail: record.firmEmail,
          }}
        />
      </section>

      <section aria-labelledby="photo-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="photo-heading" className="mb-4 text-2xl font-semibold">
          Photo (optional)
        </h2>
        <PhotoForm
          associationId={associationId}
          photo={
            record.homepagePhoto && {
              src: `/associations/${associationId}/files/${record.homepagePhoto.fileId}`,
              altText: record.homepagePhoto.altText,
            }
          }
        />
      </section>
    </main>
  );
}
