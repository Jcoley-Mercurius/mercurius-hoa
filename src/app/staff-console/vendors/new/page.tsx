import type { Metadata } from "next";
import Link from "next/link";

import { PageFrame } from "../../page-frame";
import { requireStaff } from "../../session";
import { AddVendorForm } from "../../vendor-forms";

export const metadata: Metadata = { title: "Add a Vendor" };

/** Adds a Vendor record for a Marketplace Vendor, with details copied from its listing (D-021, D-104). */
export default async function NewVendor() {
  const staff = await requireStaff();
  return (
    <PageFrame title="Add a Vendor" staff={staff}>
      <p className="mb-2">
        <Link href="/vendors" prefetch={false}>
          All Vendors
        </Link>
      </p>
      <p className="mb-8 max-w-prose">
        One record per Marketplace Vendor. Copy its details from its Marketplace listing: Mercurius HOA never reads
        Marketplace itself.
      </p>
      <AddVendorForm />
    </PageFrame>
  );
}
