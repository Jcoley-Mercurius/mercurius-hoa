import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { formatCalendarDate, formatInstant } from "@/lib/format";
import { ACCEPTANCE_METHODS } from "@/server/referrals/terms";
import { referralChecksOfVendor } from "@/server/staff-console/referrals";
import { staffServices } from "@/server/staff-console/runtime";
import { getVendor, mercuriusToday, type Acceptance, type VendorRecord } from "@/server/staff-console/vendors";
import { STAFF_TIME_ZONE, termsStandingText } from "../../describe";
import { PageFrame } from "../../page-frame";
import { requireStaff } from "../../session";
import { CorrectAcceptanceForm, EditVendorForm, RecordAcceptanceForm } from "../../vendor-forms";

type Props = {
  params: Promise<{ vendorId: string }>;
  searchParams: Promise<{ done?: string }>;
};

export const metadata: Metadata = { title: "Vendor" };

const DONE: Record<string, string> = {
  added: "Vendor added.",
  edited: "Details saved. The earlier details are kept below.",
  accepted: "Acceptance recorded.",
  corrected: "Correction recorded. The entry it replaces is kept, marked corrected.",
};

/**
 * One Vendor record (D-104): its Marketplace ID and copied details, where it
 * stands on the Referral Terms in effect, every acceptance entry, corrections
 * included (D-112), and the check recorded with each Referral (D-105). A demo
 * Vendor (D-152) is shown but can't be changed here.
 */
export default async function VendorPage({ params, searchParams }: Props) {
  const staff = await requireStaff();
  const { vendorId } = await params;
  const { done } = await searchParams;
  const services = staffServices();
  const vendor = await getVendor(services, vendorId);
  if (!vendor) notFound();
  const today = mercuriusToday(services);
  const terms = vendor.terms.map(({ id, label }) => ({ id, label }));
  const checks = await referralChecksOfVendor(services, vendor.id);

  return (
    <PageFrame title={vendor.businessName} staff={staff}>
      <p className="mb-2">
        <Link href="/vendors" prefetch={false}>
          All Vendors
        </Link>
      </p>
      {done && DONE[done] && (
        <p role="status" className="mb-6 font-semibold">
          {DONE[done]}
        </p>
      )}
      {vendor.demo && (
        <p className="mb-6 max-w-prose font-semibold">
          A demo Vendor, shared by every demo Association. Only the demo seed makes or changes it, and it is never listed.
        </p>
      )}

      <Details vendor={vendor} />

      <section aria-labelledby="terms" className="mt-10">
        <h2 id="terms" className="mb-3 text-2xl font-semibold">
          Referral Terms
        </h2>
        <p className="mb-6">{termsStandingText(vendor.standing)}.</p>
        {vendor.acceptances.length === 0 ? (
          <p className="mb-6">No acceptances recorded.</p>
        ) : (
          <ol className="mb-8 max-w-3xl space-y-6">
            {vendor.acceptances.map((acceptance) => (
              <li key={acceptance.id} className="border-l-4 border-border pl-4">
                <AcceptanceEntry acceptance={acceptance} all={vendor.acceptances} />
                {!vendor.demo && !acceptance.correctedById && terms.length > 0 && (
                  <details className="mt-3">
                    <summary className="cursor-pointer underline underline-offset-4">Correct this entry</summary>
                    <div className="mt-4">
                      <CorrectAcceptanceForm vendorId={vendor.id} acceptance={acceptance} terms={terms} today={today} />
                    </div>
                  </details>
                )}
              </li>
            ))}
          </ol>
        )}
        {!vendor.demo &&
          (terms.length === 0 ? (
            <p>
              No Referral Terms have been published yet.{" "}
              <Link href="/referral-terms" prefetch={false}>
                Publish a version
              </Link>{" "}
              first.
            </p>
          ) : (
            <>
              <h3 className="mb-4 text-xl font-semibold">Record an acceptance</h3>
              <RecordAcceptanceForm vendorId={vendor.id} terms={terms} today={today} />
            </>
          ))}
      </section>

      <section aria-labelledby="checks" className="mt-10">
        <h2 id="checks" className="mb-3 text-2xl font-semibold">
          Referrals
        </h2>
        {checks.length === 0 ? (
          <p>Not referred yet.</p>
        ) : (
          <ol className="max-w-3xl space-y-4">
            {checks.map((check) => (
              <li key={check.candidateId} className="border-l-4 border-border pl-4">
                <p className="font-semibold">
                  <Link href={`/referral-requests/${check.referralRequestId}`} prefetch={false}>
                    {check.associationName}: {check.title}
                  </Link>
                </p>
                <p>
                  Checked by {check.staffName}, {formatInstant(check.checkedAt, STAFF_TIME_ZONE)}: active on
                  Marketplace, all nine checklist items current, {check.termsLabel} accepted. Licence expires{" "}
                  {formatCalendarDate(check.licenceExpiresOn)}; insurance expires{" "}
                  {formatCalendarDate(check.insuranceExpiresOn)}.
                </p>
                {check.warnings.map((warning) => (
                  <p key={warning} className="font-semibold">
                    Warning: {warning}
                  </p>
                ))}
              </li>
            ))}
          </ol>
        )}
      </section>

      {!vendor.demo && (
        <section aria-labelledby="change" className="mt-10">
          <h2 id="change" className="mb-3 text-2xl font-semibold">
            Change the details
          </h2>
          <p className="mb-6 max-w-prose">
            When the Vendor&apos;s Marketplace listing changes. The change is a new version; the earlier details are kept,
            and Candidates already referred keep the details they were given.
          </p>
          <EditVendorForm vendorId={vendor.id} current={vendor} />
        </section>
      )}

      {vendor.detailHistory.length > 1 && (
        <section aria-labelledby="history" className="mt-10">
          <h2 id="history" className="mb-3 text-2xl font-semibold">
            Earlier details
          </h2>
          <ol className="max-w-3xl space-y-4">
            {vendor.detailHistory.slice(1).map((details, index) => (
              <li key={details.recordedAt.toISOString()} className="border-l-4 border-border pl-4">
                <p className="font-semibold">
                  Until {formatInstant(vendor.detailHistory[index]!.recordedAt, STAFF_TIME_ZONE)}
                </p>
                <p>
                  {details.businessName}; {details.contactName}, {details.email}, {details.phone}
                  {details.website ? `; ${details.website}` : ""}
                </p>
                <p>{details.services}</p>
                <p className="text-muted-foreground">
                  Recorded by {details.staffName}, {formatInstant(details.recordedAt, STAFF_TIME_ZONE)}
                </p>
              </li>
            ))}
          </ol>
        </section>
      )}
    </PageFrame>
  );
}

function Details({ vendor }: { vendor: VendorRecord }) {
  return (
    <dl className="grid max-w-3xl grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-[14rem_1fr]">
      <dt className="font-semibold">Marketplace ID</dt>
      <dd className="break-all">{vendor.marketplaceId}</dd>
      <dt className="font-semibold">Contact</dt>
      <dd>{vendor.contactName}</dd>
      <dt className="font-semibold">E-mail address</dt>
      <dd className="break-all">{vendor.email}</dd>
      <dt className="font-semibold">Telephone</dt>
      <dd>{vendor.phone}</dd>
      <dt className="font-semibold">Website</dt>
      <dd className="break-all">{vendor.website ?? "None given"}</dd>
      <dt className="font-semibold">Services</dt>
      <dd>{vendor.services}</dd>
      <dt className="font-semibold">Added</dt>
      <dd>
        {formatInstant(vendor.createdAt, STAFF_TIME_ZONE)} by {vendor.createdByName}
      </dd>
    </dl>
  );
}

function AcceptanceEntry({ acceptance, all }: { acceptance: Acceptance; all: readonly Acceptance[] }) {
  const corrects = acceptance.correctsId ? all.find((entry) => entry.id === acceptance.correctsId) : null;
  return (
    <>
      <p className="font-semibold">
        {acceptance.termsLabel}, accepted {formatCalendarDate(acceptance.acceptedOn)}
        {acceptance.correctedById && <span className="font-normal"> (corrected: replaced by a later entry)</span>}
      </p>
      <p>
        Signed by {acceptance.signerName}, {acceptance.signerTitle}. {ACCEPTANCE_METHODS[acceptance.method]}.
      </p>
      <p>
        <a href={`/mercurius-files/${acceptance.file.id}`}>{acceptance.file.fileName ?? "Signed copy"}</a>
      </p>
      {corrects && (
        <p>
          Corrects the entry recorded {formatInstant(corrects.recordedAt, STAFF_TIME_ZONE)}: {acceptance.correctionReason}
        </p>
      )}
      <p className="text-muted-foreground">
        Recorded by {acceptance.staffName}, {formatInstant(acceptance.recordedAt, STAFF_TIME_ZONE)}
      </p>
    </>
  );
}

