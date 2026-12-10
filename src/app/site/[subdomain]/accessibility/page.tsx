import type { Metadata } from "next";

import { FirmAddress } from "../firm-address";
import { publicSite } from "../load";

export const metadata: Metadata = { title: "Accessibility" };

/**
 * The Association's Accessibility page (D-162), linked from the footer of every
 * Public Site and Owner Area page. It states the aim with no conformance claim
 * (D-163), the known limits, and how to ask the Management Firm for a document in
 * another format (L-29). There is no form and nothing is recorded (D-024).
 */
export default async function AccessibilityPage({ params }: { params: Promise<{ subdomain: string }> }) {
  const site = await publicSite((await params).subdomain);
  const { firm } = site;
  return (
    <main className="mx-auto max-w-3xl px-6 py-10">
      <h1 className="text-4xl font-semibold">Accessibility</h1>
      <p className="mt-4 max-w-prose text-lg">
        {site.displayName}&apos;s website, including its Owner Area, aims to meet WCAG 2.2 AA, the Web Content
        Accessibility Guidelines at level AA.
      </p>

      <section aria-labelledby="limits-heading" className="mt-10">
        <h2 id="limits-heading" className="text-2xl font-semibold">
          Known limits
        </h2>
        <ul className="mt-2 max-w-prose list-disc space-y-2 pl-6">
          <li>
            Documents on this website, such as the papers for a meeting and the Association&apos;s official records,
            are files that {firm.name} posts. Some may not work well with a screen reader or other assistive
            technology: a scanned page, for example, may have no text that can be read out or searched.
          </li>
          <li>
            The form for asking for Owner Area access includes a check that you are a person. If you can&apos;t
            complete it, contact {firm.name} instead.
          </li>
        </ul>
      </section>

      <section aria-labelledby="formats-heading" className="mt-10">
        <h2 id="formats-heading" className="text-2xl font-semibold">
          Asking for a document in another format
        </h2>
        <p className="mt-2 max-w-prose">
          If you can&apos;t use a document on this website, ask {firm.name}, which manages the Association, for it in
          another format, such as large print or a version a screen reader can read. Say which document you need and
          the format that works for you. Contact them in the same way about any other problem using this website.
        </p>
        <FirmAddress firm={firm} className="mt-4" />
      </section>
    </main>
  );
}
