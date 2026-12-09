import type { Metadata } from "next";
import Link from "next/link";

import { formatCalendarDate, formatInstant } from "@/lib/format";
import { currentTerms, formatRate } from "@/server/referrals/terms";
import { staffServices } from "@/server/staff-console/runtime";
import { listReferralTerms, mercuriusToday } from "@/server/staff-console/vendors";
import { STAFF_TIME_ZONE } from "../describe";
import { PageFrame } from "../page-frame";
import { requireStaff } from "../session";
import { PublishTermsForm } from "../vendor-forms";

type Props = { searchParams: Promise<{ done?: string }> };

export const metadata: Metadata = { title: "Referral Terms" };

/**
 * The Referral Terms versions (D-112), latest effective first, with the one in
 * effect today marked. A version is never changed: a mistake is put right by a
 * new version. The demo terms are never listed (D-152).
 */
export default async function ReferralTerms({ searchParams }: Props) {
  const staff = await requireStaff();
  const { done } = await searchParams;
  const services = staffServices();
  const versions = await listReferralTerms(services);
  const today = mercuriusToday(services);
  const current = currentTerms(versions, today);

  return (
    <PageFrame title="Referral Terms" staff={staff}>
      <p className="mb-2">
        <Link href="/vendors" prefetch={false}>
          All Vendors
        </Link>
      </p>
      {done === "published" && (
        <p role="status" className="mb-6 font-semibold">
          Referral Terms published.
        </p>
      )}
      <p className="mb-8 max-w-prose">
        A Vendor must accept the version in effect before its next Referral. Its Referral Fee uses the rate in the version
        it had accepted when it was referred.
      </p>

      {versions.length === 0 ? (
        <p className="mb-10">No Referral Terms have been published yet.</p>
      ) : (
        <table className="mb-10 w-full border-collapse text-left">
          <caption className="sr-only">Referral Terms versions, latest effective first</caption>
          <thead>
            <tr className="border-b-2 border-foreground/60">
              <th scope="col" className="py-2 pr-4">Version</th>
              <th scope="col" className="py-2 pr-4">Effective</th>
              <th scope="col" className="py-2 pr-4">Rate</th>
              <th scope="col" className="py-2">Published</th>
            </tr>
          </thead>
          <tbody>
            {versions.map((version) => (
              <tr key={version.id} className="border-b border-border align-top">
                <th scope="row" className="py-3 pr-4 font-normal">
                  <a href={`/mercurius-files/${version.document.id}`}>{version.label}</a>
                  {version.id === current?.id && <span className="mt-1 block font-semibold">In effect</span>}
                  {version.effectiveOn > today && <span className="mt-1 block text-muted-foreground">Not yet in effect</span>}
                </th>
                <td className="py-3 pr-4">{formatCalendarDate(version.effectiveOn)}</td>
                <td className="py-3 pr-4">{formatRate(version.rateBasisPoints)}</td>
                <td className="py-3">
                  {formatInstant(version.publishedAt, STAFF_TIME_ZONE)} by {version.staffName}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <section aria-labelledby="publish">
        <h2 id="publish" className="mb-4 text-2xl font-semibold">
          Publish a new version
        </h2>
        <PublishTermsForm today={today} />
      </section>
    </PageFrame>
  );
}
