import type { Metadata } from "next";
import Link from "next/link";

import type { Words } from "@/lib/words";
import { viewOwnerInvitation, type OwnerInvitationView } from "@/server/owner-area/invitations";
import { ownerAreaServices } from "@/server/people/runtime";
import { publicSite } from "../../load";
import { FirmContact } from "../../owner-area-frame";
import { AcceptExistingOwnerForm, AcceptNewOwnerForm, OwnerSignOutButton } from "../../owner-forms";
import { currentVisitor } from "../../owner-session";

export const metadata: Metadata = { title: "Accept your invitation" };

type Props = { params: Promise<{ subdomain: string; token: string }> };

function Page({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="mx-auto max-w-3xl px-6 py-10">
      <h1 className="mb-6 text-3xl font-semibold">{title}</h1>
      {children}
    </main>
  );
}

/** Who the invitation is for, as the Roster has them. */
function RosterPerson({ invitation, words }: { invitation: OwnerInvitationView; words: Words }) {
  return (
    <dl className="mb-6 grid max-w-2xl grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-[auto_1fr]">
      <dt className="font-semibold">Name</dt>
      <dd>{invitation.name}</dd>
      {invitation.onBehalfOf && (
        <>
          <dt className="font-semibold">On behalf of</dt>
          <dd>
            {invitation.onBehalfOf.name} ({invitation.onBehalfOf.basis})
          </dd>
        </>
      )}
      <dt className="font-semibold">{invitation.parcels.length === 1 ? words.parcel : words.parcels}</dt>
      <dd>
        <ul className="space-y-1">
          {invitation.parcels.map((parcel) => (
            <li key={parcel.parcelId}>
              {parcel.parcelId}, {parcel.propertyAddress}
            </li>
          ))}
        </ul>
      </dd>
    </dl>
  );
}

/** An Owner Area invitation's link, on the Association's own address (D-057). */
export default async function OwnerInvitation({ params }: Props) {
  const { subdomain, token } = await params;
  const site = await publicSite(subdomain);
  const services = ownerAreaServices();
  const invitation = await viewOwnerInvitation(services.database, site.associationId, token, services.clock.now());
  const title = `Your ${site.displayName} Owner Area login`;

  if (!invitation) {
    return (
      <Page title="This invitation link isn't valid">
        <p className="max-w-prose">Check that you copied the whole link from the e-mail.</p>
      </Page>
    );
  }
  switch (invitation.status) {
    case "expired":
      return (
        <Page title="This invitation has expired">
          <p className="max-w-prose">
            Invitations last 7 days. Ask <FirmContact site={site} /> to send a new one.
          </p>
        </Page>
      );
    case "replaced":
      return (
        <Page title="A newer invitation was sent">
          <p className="max-w-prose">Use the link in the latest invitation e-mail.</p>
        </Page>
      );
    case "accepted":
      return (
        <Page title="This invitation has been accepted">
          <p>
            <Link href="/sign-in">Sign in to the Owner Area</Link>.
          </p>
        </Page>
      );
    case "open":
      break;
  }

  if (!invitation.statement) {
    return (
      <Page title={title}>
        <p className="max-w-prose">
          The Association&apos;s Roster no longer shows you as owning a {site.words.parcel} here, so this invitation can&apos;t give
          you access. If that&apos;s wrong, contact <FirmContact site={site} />.
        </p>
      </Page>
    );
  }

  const intro = (
    <>
      <p className="mb-6 max-w-prose">
        {invitation.fromAccessRequest
          ? `Your request for access to the Owner Area of ${site.displayName}'s website has been granted. The Owner Area is where the Association's official documents are posted for ${site.words.parcelOwners}.`
          : `You're invited to the Owner Area of ${site.displayName}'s website, where the Association's official documents are posted for ${site.words.parcelOwners}.`}{" "}
        The Roster has you as:
      </p>
      <RosterPerson invitation={invitation} words={site.words} />
    </>
  );

  if (!invitation.existingLoginId) {
    return (
      <Page title={title}>
        {intro}
        <AcceptNewOwnerForm subdomain={subdomain} token={token} email={invitation.email} statement={invitation.statement} />
      </Page>
    );
  }

  // The address already has a login (D-059): they sign in with it here to accept.
  const visitor = await currentVisitor(site.associationId);
  if (visitor.kind === "signed-out") {
    return (
      <Page title={title}>
        {intro}
        <p className="max-w-prose">
          You already have a Mercurius HOA login as <strong>{invitation.email}</strong>. Sign in with it to accept.
        </p>
        <p className="mt-6">
          <Link href={`/sign-in?next=${encodeURIComponent(`/invitation/${token}`)}`} className="text-lg font-semibold">
            Sign in to accept
          </Link>
        </p>
      </Page>
    );
  }
  if (visitor.person.id !== invitation.existingLoginId) {
    return (
      <Page title={title}>
        <p className="mb-6 max-w-prose">
          This invitation is for <strong>{invitation.email}</strong>, but you&apos;re signed in as {visitor.person.email}.
          Sign out, then open the link again.
        </p>
        <OwnerSignOutButton />
      </Page>
    );
  }
  return (
    <Page title={title}>
      {intro}
      <AcceptExistingOwnerForm subdomain={subdomain} token={token} statement={invitation.statement} />
    </Page>
  );
}
