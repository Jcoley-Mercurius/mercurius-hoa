import type { Metadata } from "next";

import { DEMO_LOGIN_UNCHANGED } from "@/server/owner-area/your-login";
import { publicSite } from "../../load";
import { NoAccess, OwnerAreaFrame } from "../../owner-area-frame";
import { ChangeEmailForm, ChangePasswordForm } from "../../owner-forms";
import { requireVisitor } from "../../owner-session";

export const metadata: Metadata = { title: "Your login" };

type Props = { params: Promise<{ subdomain: string }>; searchParams: Promise<{ changed?: string }> };

const CHANGED: Record<string, string> = {
  password: "Your password is changed. You've been signed out everywhere else.",
  "email-requested": "Check your new address for the link that confirms it. Until you open it, sign in as before.",
  email: "Your login e-mail is changed. Sign in with it from now on.",
};

/**
 * The owner's own login (D-062): its e-mail and password. The login is not the
 * Roster; changing it doesn't change how the Association sends notices (D-059).
 */
export default async function YourLoginPage({ params, searchParams }: Props) {
  const { subdomain } = await params;
  const { changed } = await searchParams;
  const site = await publicSite(subdomain);
  const visitor = await requireVisitor(site, "/owner-area/your-login");
  if (visitor.kind === "no-access") return <NoAccess site={site} suspended={visitor.suspended} />;
  const { email } = visitor.person;

  return (
    <OwnerAreaFrame subdomain={subdomain} site={site} visitor={visitor} current="/owner-area/your-login">
      <h1 className="text-3xl font-semibold">Your login</h1>
      <p role="status" className="mt-4 min-h-6 max-w-prose font-semibold text-success">
        {(changed && CHANGED[changed]) ?? null}
      </p>
      <p className="mt-2 max-w-prose">
        You sign in as <strong>{email}</strong>. This is your login alone. Changing it doesn&apos;t change how{" "}
        {site.displayName} sends you notices.
      </p>

      {site.demo ? (
        <p className="mt-6 max-w-prose rounded-md bg-notice p-4 text-notice-foreground">{DEMO_LOGIN_UNCHANGED}</p>
      ) : (
        <>
          <section aria-labelledby="email-heading" className="mt-10 border-t border-border pt-8">
            <h2 id="email-heading" className="mb-4 text-2xl font-semibold">
              Change your login e-mail
            </h2>
            <ChangeEmailForm subdomain={subdomain} currentEmail={email} />
          </section>

          <section aria-labelledby="password-heading" className="mt-10 border-t border-border pt-8">
            <h2 id="password-heading" className="mb-4 text-2xl font-semibold">
              Change your password
            </h2>
            <ChangePasswordForm subdomain={subdomain} currentEmail={email} />
          </section>
        </>
      )}
    </OwnerAreaFrame>
  );
}
