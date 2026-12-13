import type { Metadata } from "next";
import Link from "next/link";

import type { Words } from "@/lib/words";
import { rosterColumns, type RosterColumnKey } from "@/server/roster/roster-csv";
import { requireManagerOf, wordsOf } from "../../../../session";
import { UploadRosterForm } from "../forms";

type Props = { params: Promise<{ associationId: string }> };

export const metadata: Metadata = { title: "Upload the Roster" };

const columnNotes = ({ parcel, parcels }: Words): Record<RosterColumnKey, string> => ({
  parcelId: "As the county writes it. Uploads are matched to the Roster on this.",
  propertyAddress: `The ${parcel}'s own address. The same on every row for the ${parcel}.`,
  ownerName: `One owner per row. Joint owners take a row each; an owner of two ${parcels} takes a row on each, with the same name.`,
  mailingAddress: "Where the owner is mailed, which can differ from the property address.",
  representative: "For an entity owner, such as an LLC, trust or estate: a named person who acts for it. One per row.",
  representativeBasis: "Why the representative acts for the entity, such as managing member or trustee.",
  noticeEmail: "Only with the owner's signed consent to notice by e-mail.",
  emailConsentDate: "The date of the signed consent, such as 2026-03-14. Needed with a notice e-mail.",
  emailConsentSource: "Where the consent is, such as “Signed consent form”. Needed with a notice e-mail.",
  telephone: "Optional.",
});

/** Loading the Roster by CSV, with an error preview and a diff before anything is saved (D-056). */
export default async function UploadRosterPage({ params }: Props) {
  const { associationId } = await params;
  await requireManagerOf(associationId);
  const words = await wordsOf(associationId);
  const notes = columnNotes(words);

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <p>
        <Link href={`/associations/${associationId}/roster`}>Back to the Roster</Link>
      </p>
      <h1 className="mt-4 text-3xl font-semibold">Upload the Roster</h1>
      <p className="mt-4 max-w-prose">
        Upload the whole Roster as a CSV, one row per {words.parcel} and owner. The file is checked and compared with
        the Roster first, matched on {words.parcel.toLowerCase()} ID and then owner name. You see every problem, and what would be added, changed and
        removed, before anything is saved. Anyone a removal would leave with no access at all is named for you to
        confirm.
      </p>
      <p className="mt-4">
        <a href={`/associations/${associationId}/roster/template`} download>
          Download the CSV template
        </a>
      </p>

      <section aria-labelledby="columns-heading" className="mt-8 border-t border-border pt-8">
        <h2 id="columns-heading" className="mb-4 text-2xl font-semibold">
          The template&apos;s columns
        </h2>
        <table className="w-full border-collapse text-left">
          <caption className="sr-only">Each column, whether it is required, and what goes in it</caption>
          <thead>
            <tr className="border-b-2 border-foreground/60">
              <th scope="col" className="py-2 pr-4">Column</th>
              <th scope="col" className="py-2 pr-4">Required</th>
              <th scope="col" className="py-2">What goes in it</th>
            </tr>
          </thead>
          <tbody>
            {rosterColumns(words).map((column) => (
              <tr key={column.key} className="border-b border-border align-top">
                <th scope="row" className="py-2 pr-4 font-semibold whitespace-nowrap">{column.header}</th>
                <td className="py-2 pr-4">{column.required ? "Yes" : "No"}</td>
                <td className="py-2">{notes[column.key]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section aria-labelledby="upload-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="upload-heading" className="mb-4 text-2xl font-semibold">
          Check a file
        </h2>
        <UploadRosterForm associationId={associationId} words={words} />
      </section>
    </main>
  );
}
