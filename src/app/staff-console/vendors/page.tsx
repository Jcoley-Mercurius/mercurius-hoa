import type { Metadata } from "next";
import Link from "next/link";

import { staffServices } from "@/server/staff-console/runtime";
import { listVendors } from "@/server/staff-console/vendors";
import { termsStandingText } from "../describe";
import { PageFrame } from "../page-frame";
import { requireStaff } from "../session";

export const metadata: Metadata = { title: "Vendors" };

/**
 * The Mercurius-side Vendor records (D-104): one per Marketplace Vendor, by
 * business name, with where each stands on the Referral Terms in effect. Demo
 * Vendors are never listed (D-152).
 */
export default async function Vendors() {
  const staff = await requireStaff();
  const vendors = await listVendors(staffServices());

  return (
    <PageFrame title="Vendors" staff={staff}>
      <p className="mb-4 max-w-prose">
        Mercurius&apos;s own record of each Marketplace Vendor it may refer. Managers never see these records.
      </p>
      <p className="mb-8 flex flex-wrap gap-6">
        <Link href="/vendors/new" prefetch={false} className="text-lg font-semibold">
          Add a Vendor
        </Link>
        <Link href="/referral-terms" prefetch={false}>
          Referral Terms
        </Link>
      </p>
      {vendors.length === 0 ? (
        <p>No Vendors yet.</p>
      ) : (
        <table className="w-full border-collapse text-left">
          <caption className="sr-only">Vendors, by business name</caption>
          <thead>
            <tr className="border-b-2 border-foreground/60">
              <th scope="col" className="py-2 pr-4">Vendor</th>
              <th scope="col" className="py-2 pr-4">Marketplace ID</th>
              <th scope="col" className="py-2 pr-4">Contact</th>
              <th scope="col" className="py-2">Referral Terms</th>
            </tr>
          </thead>
          <tbody>
            {vendors.map((vendor) => (
              <tr key={vendor.id} className="border-b border-border align-top">
                <th scope="row" className="py-3 pr-4 font-normal">
                  <Link href={`/vendors/${vendor.id}`} prefetch={false}>
                    {vendor.businessName}
                  </Link>
                </th>
                <td className="py-3 pr-4 break-all">{vendor.marketplaceId}</td>
                <td className="py-3 pr-4">
                  {vendor.contactName}
                  <span className="block break-all">{vendor.email}</span>
                </td>
                <td className="py-3">{termsStandingText(vendor.standing)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </PageFrame>
  );
}
