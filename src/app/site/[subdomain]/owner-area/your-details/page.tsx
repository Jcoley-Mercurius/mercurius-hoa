import type { Metadata } from "next";

import { yourDetails } from "@/server/owner-area/access";
import { ownerAreaServices } from "@/server/people/runtime";
import { publicSite } from "../../load";
import { FirmContact, NoAccess, OwnerAreaFrame } from "../../owner-area-frame";
import { RevokeOwnConsentForm } from "../../owner-forms";
import { requireVisitor } from "../../owner-session";

export const metadata: Metadata = { title: "Your details" };

type Props = { params: Promise<{ subdomain: string }>; searchParams: Promise<{ consent?: string }> };

/**
 * The read-only Your details panel (D-062): name, Parcels, mailing address and
 * whether e-mail notice consent is on file, with Revoke. Never the Roster's
 * e-mail or telephone, not even the owner's own (§ 720.303(5)(g)6, L-22).
 */
export default async function YourDetailsPage({ params, searchParams }: Props) {
  const { subdomain } = await params;
  const { consent } = await searchParams;
  const site = await publicSite(subdomain);
  const visitor = await requireVisitor(site, "/owner-area/your-details");
  if (visitor.kind === "no-access") return <NoAccess site={site} suspended={visitor.suspended} />;
  const details = await yourDetails(ownerAreaServices().database, site.associationId, visitor.person.id);

  return (
    <OwnerAreaFrame subdomain={subdomain} site={site} visitor={visitor} current="/owner-area/your-details">
      <h1 className="text-3xl font-semibold">Your details</h1>
      <p role="status" className="mt-4 min-h-6 max-w-prose font-semibold text-success">
        {consent === "revoked"
          ? "Your consent is revoked. The Association has deleted the e-mail address it held for notices."
          : null}
      </p>
      <p className="mt-2 max-w-prose">
        As the Association holds them on its Roster. To correct anything here, contact <FirmContact site={site} />.
      </p>

      {details.map((detail) => (
        <section
          key={detail.ownerId}
          aria-label={detail.onBehalfOf ? `For ${detail.onBehalfOf.name}` : "Your details"}
          className="mt-8 border-t border-border pt-6"
        >
          <dl className="grid max-w-2xl grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-[auto_1fr]">
            <dt className="font-semibold">Name</dt>
            <dd>{detail.name}</dd>
            {detail.onBehalfOf && (
              <>
                <dt className="font-semibold">On behalf of</dt>
                <dd>
                  {detail.onBehalfOf.name} ({detail.onBehalfOf.basis})
                </dd>
              </>
            )}
            <dt className="font-semibold">{detail.parcels.length === 1 ? site.words.parcel : site.words.parcels}</dt>
            <dd>
              <ul className="space-y-1">
                {detail.parcels.map((parcel) => (
                  <li key={parcel.parcelId}>
                    {parcel.parcelId}, {parcel.propertyAddress}
                  </li>
                ))}
              </ul>
            </dd>
            <dt className="font-semibold">Mailing address</dt>
            <dd className="whitespace-pre-line">{detail.mailingAddress}</dd>
            <dt className="font-semibold">Consent to notices by e-mail</dt>
            <dd>
              {detail.emailConsentOnFile ? "Yes, on file" : "No"}
              {detail.emailConsentOnFile && <RevokeOwnConsentForm subdomain={subdomain} ownerId={detail.ownerId} />}
            </dd>
          </dl>
        </section>
      ))}
    </OwnerAreaFrame>
  );
}
