import type { Metadata } from "next";
import Link from "next/link";

import type { Words } from "@/lib/words";
import { bulkInviteColumns, type BulkInviteColumnKey } from "@/server/owner-area/bulk-invite-csv";
import { requireManagerOf, wordsOf } from "../../../../session";
import { BulkInviteForm } from "../forms";

type Props = { params: Promise<{ associationId: string }> };

export const metadata: Metadata = { title: "Invite owners in bulk" };

const columnNotes = ({ parcel }: Words): Record<BulkInviteColumnKey, string> => ({
  parcelId: "As on the Roster. The row is matched to the Roster on this and the owner name.",
  ownerName: `An owner of that ${parcel}, as the Roster names them. For an entity owner, such as an LLC or trust, name one of its representatives: each gets their own login.`,
  email:
    "Where the invitation goes, which becomes their login. Leave it blank to use the owner's notice e-mail on the Roster. A representative always needs one here.",
});

/** Inviting many owners at once from a CSV, with an error preview, never changing the Roster (D-146). */
export default async function BulkInvitePage({ params }: Props) {
  const { associationId } = await params;
  await requireManagerOf(associationId);
  const words = await wordsOf(associationId);
  const notes = columnNotes(words);

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <p>
        <Link href={`/associations/${associationId}/roster`}>Back to the Roster</Link>
      </p>
      <h1 className="mt-4 text-3xl font-semibold">Invite owners in bulk</h1>
      <p className="mt-4 max-w-prose">
        Invite many owners to the Owner Area at once from a CSV of their {words.parcel.toLowerCase()} IDs, names and e-mail addresses. The
        file is checked against the Roster first, and you see every problem, and who would be invited, before anything
        is sent. People who already have a login are left out, and an owner named on several rows is invited once.
      </p>
      <p className="mt-4 max-w-prose">
        The addresses are kept on the invitations only. They never change the Roster, and an invitation is never
        consent to notices by e-mail.
      </p>
      <p className="mt-4">
        <a href={`/associations/${associationId}/roster/invite/template`} download>
          Download the bulk-invite CSV template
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
            {bulkInviteColumns(words).map((column) => (
              <tr key={column.key} className="border-b border-border align-top">
                <th scope="row" className="py-2 pr-4 font-semibold whitespace-nowrap">{column.header}</th>
                <td className="py-2 pr-4">{column.required ? "Yes" : "No"}</td>
                <td className="py-2">{notes[column.key]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section aria-labelledby="check-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="check-heading" className="mb-4 text-2xl font-semibold">
          Check a file
        </h2>
        <BulkInviteForm associationId={associationId} />
      </section>
    </main>
  );
}
