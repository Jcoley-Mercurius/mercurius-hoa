import type { Metadata } from "next";
import { connection } from "next/server";

import { mercuriusHelpEmail } from "@/server/env";

export const metadata: Metadata = { title: { absolute: "Accessibility · Mercurius HOA" } };

/**
 * The one Mercurius-wide Accessibility page (D-162), at app.<HOA domain>/accessibility,
 * linked from the footer of the Workspace, the Staff Console and the Board Packet
 * share-link viewer. It states the aim with no conformance claim (D-163), the known
 * limits, a Mercurius contact for problems with the app itself, and that a document
 * in another format comes from the Association's Management Firm (L-29).
 */
export default async function MercuriusAccessibilityPage() {
  // Read the contact at request time, not when the page is built.
  await connection();
  const help = mercuriusHelpEmail();
  return (
    <>
      <header className="border-b border-border">
        <p className="mx-auto max-w-3xl px-6 py-4 text-lg font-semibold">Mercurius HOA</p>
      </header>
      <main className="mx-auto max-w-3xl px-6 py-10">
        <h1 className="text-4xl font-semibold">Accessibility</h1>
        <p className="mt-4 max-w-prose text-lg">
          Mercurius HOA aims to meet WCAG 2.2 AA, the Web Content Accessibility Guidelines at level AA. The aim covers
          the Workspace where Managers run their Associations, the Mercurius Staff Console, Board Packet links, and the
          PDFs Mercurius HOA makes, such as Board Packets and printable Notices. Each Association&apos;s own website
          has its own Accessibility page, linked from the foot of every page.
        </p>

        <section aria-labelledby="limits-heading" className="mt-10">
          <h2 id="limits-heading" className="text-2xl font-semibold">
            Known limits
          </h2>
          <ul className="mt-2 max-w-prose list-disc space-y-2 pl-6">
            <li>
              Files that Managers upload, such as scanned documents, may not work with a screen reader or other
              assistive technology. Mercurius HOA warns a Manager when a PDF that owners will see has no searchable
              text or isn&apos;t tagged for screen readers, but it still lets them post it.
            </li>
            <li>
              In a Board Packet, the Bids are attached as the Vendors supplied them, and they may not be accessible.
            </li>
          </ul>
        </section>

        <section aria-labelledby="formats-heading" className="mt-10">
          <h2 id="formats-heading" className="text-2xl font-semibold">
            Asking for a document in another format
          </h2>
          <p className="mt-2 max-w-prose">
            An Association&apos;s documents come from its Management Firm. To ask for one in another format, such as
            large print or a version a screen reader can read, contact the Management Firm. Their details are on the
            Association&apos;s website and its Accessibility page.
          </p>
        </section>

        <section aria-labelledby="problems-heading" className="mt-10">
          <h2 id="problems-heading" className="text-2xl font-semibold">
            Problems with Mercurius HOA
          </h2>
          <p className="mt-2 max-w-prose">
            If something in Mercurius HOA itself stops you using it, e-mail Mercurius at{" "}
            <a href={`mailto:${help}`}>{help}</a>. Say which page you were on and what happened.
          </p>
        </section>
      </main>
    </>
  );
}
