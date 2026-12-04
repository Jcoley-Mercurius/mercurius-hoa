import type { Metadata } from "next";
import Link from "next/link";

import { viewLoginEmailChange } from "@/server/owner-area/your-login";
import { ownerAreaServices } from "@/server/people/runtime";
import { publicSite } from "../../load";
import { FirmContact } from "../../owner-area-frame";
import { ConfirmEmailChangeForm } from "../../owner-forms";

export const metadata: Metadata = { title: "Confirm your new login e-mail" };

type Props = { params: Promise<{ subdomain: string; token: string }> };

/**
 * The link sent to a new login e-mail (D-062). Opening it changes nothing: the
 * owner confirms with a button, so a mail scanner following links can't.
 */
export default async function ConfirmEmailPage({ params }: Props) {
  const { subdomain, token } = await params;
  const site = await publicSite(subdomain);
  const { database, clock } = ownerAreaServices();
  const view = await viewLoginEmailChange(database, site.associationId, token, clock.now());

  return (
    <main className="mx-auto max-w-3xl px-6 py-10">
      <h1 className="mb-6 text-3xl font-semibold">Confirm your new login e-mail</h1>
      {!view ? (
        <p role="alert" className="max-w-prose">
          This link isn&apos;t valid. Check you opened the whole link from the e-mail.
        </p>
      ) : view.status === "open" ? (
        <>
          <p className="mb-6 max-w-prose">
            {view.name}, your {site.displayName} Owner Area login will change to <strong>{view.newEmail}</strong>. You
            then sign in with that address.
          </p>
          <ConfirmEmailChangeForm subdomain={subdomain} token={token} />
        </>
      ) : (
        <p role="alert" className="max-w-prose">
          {view.status === "confirmed"
            ? "This change is already confirmed. Sign in with your new address."
            : view.status === "replaced"
              ? "You asked for a newer change since. Use the link in the latest e-mail."
              : "This link has expired. Sign in and ask for the change again from Your login."}
        </p>
      )}
      <p className="mt-8">
        <Link href="/sign-in">Sign in to the Owner Area</Link>
      </p>
      <p className="mt-4 max-w-prose">
        Need help? Contact <FirmContact site={site} />.
      </p>
    </main>
  );
}
