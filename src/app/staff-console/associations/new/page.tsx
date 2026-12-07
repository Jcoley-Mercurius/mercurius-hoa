import type { Metadata } from "next";

import { FLORIDA_COUNTIES } from "@/server/associations/florida-counties";
import { CreateAssociationForm } from "../../forms";
import { PageFrame } from "../../page-frame";
import { requireStaff } from "../../session";

export const metadata: Metadata = { title: "Set up an Association" };

/**
 * Staff create every Association from its legal name, county and first Manager's
 * e-mail, with its Mercurius subdomain; there is no self-serve sign-up (D-063,
 * D-064, D-065). The Manager keeps the rest of the record.
 */
export default async function NewAssociation() {
  const staff = await requireStaff();
  return (
    <PageFrame title="Set up an Association" staff={staff}>
      <p className="mb-8 max-w-prose">
        The first Manager gets an invitation to the Workspace. The Public Site and Owner Area stay offline until a
        Manager launches them.
      </p>
      <CreateAssociationForm counties={FLORIDA_COUNTIES} />
    </PageFrame>
  );
}
