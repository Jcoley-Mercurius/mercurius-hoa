import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";

import { viewInvitation } from "@/server/people/invitations";
import { peopleServices } from "@/server/people/runtime";
import { AcceptExistingLoginForm, AcceptNewLoginForm } from "../../forms";
import { PageFrame } from "../../page-frame";
import { currentPerson } from "../../session";
import { SignOutButton } from "../../sign-out-button";

export const metadata: Metadata = { title: "Accept your invitation" };

type Props = { params: Promise<{ token: string }> };

/** A Manager invitation's link (D-068). */
export default async function Invitation({ params }: Props) {
  await connection();
  const { token } = await params;
  const services = peopleServices();
  const invitation = await viewInvitation(services.database, token, services.clock.now());

  if (!invitation) {
    return (
      <PageFrame title="This invitation link isn't valid">
        <p className="max-w-prose">Check that you copied the whole link from the e-mail.</p>
      </PageFrame>
    );
  }

  const name = invitation.associationName;
  const title = `Manage ${name}`;
  const person = await currentPerson();

  // Accepting signs the new login in, which refreshes this page. Until they
  // enrol an authenticator, they stay on the same form, which now shows enrolment.
  const justAccepted =
    invitation.status === "accepted" && person && !person.twoFactorEnabled && person.id === invitation.existingLoginId;
  if ((invitation.status === "open" && !invitation.existingLoginId) || justAccepted) {
    return (
      <PageFrame title={title}>
        <p className="mb-6 max-w-prose">
          You&apos;ve been invited to be a Manager of {name}. Set up your login, then your authenticator app.
        </p>
        <AcceptNewLoginForm token={token} email={invitation.email} accepted={Boolean(justAccepted)} words={invitation.words} />
      </PageFrame>
    );
  }

  switch (invitation.status) {
    case "expired":
      return (
        <PageFrame title="This invitation has expired">
          <p className="max-w-prose">
            Invitations last 7 days. Ask the person who invited you to manage {name} to send a new one.
          </p>
        </PageFrame>
      );
    case "replaced":
      return (
        <PageFrame title="A newer invitation was sent">
          <p className="max-w-prose">Use the link in the latest invitation e-mail for {name}.</p>
        </PageFrame>
      );
    case "withdrawn":
      return (
        <PageFrame title="This invitation was withdrawn">
          <p className="max-w-prose">
            {name} has changed its Management Firm since this invitation was sent. Ask a Manager of {name} to send a
            new one.
          </p>
        </PageFrame>
      );
    case "accepted":
      return (
        <PageFrame title="This invitation has been accepted">
          <p>
            <Link href="/sign-in">Sign in</Link> to manage {name}.
          </p>
        </PageFrame>
      );
    case "open":
      break;
  }

  if (!person?.twoFactorEnabled) {
    return (
      <PageFrame title={title}>
        <p className="max-w-prose">
          You&apos;ve been invited to be a Manager of {name}. You already have a Mercurius HOA login as{" "}
          <strong>{invitation.email}</strong>, so this adds {name} to it.
        </p>
        <p className="mt-6">
          <Link href={`/sign-in?next=${encodeURIComponent(`/invitation/${token}`)}`} className="text-lg font-semibold">
            Sign in to accept
          </Link>
        </p>
      </PageFrame>
    );
  }
  if (person.id !== invitation.existingLoginId) {
    return (
      <PageFrame title={title}>
        <p className="mb-6 max-w-prose">
          This invitation is for <strong>{invitation.email}</strong>, but you&apos;re signed in as {person.email}. Sign
          out, then open the link again.
        </p>
        <SignOutButton />
      </PageFrame>
    );
  }
  return (
    <PageFrame title={title}>
      <p className="mb-6 max-w-prose">
        You&apos;ve been invited to be a Manager of {name}. It will join the other Associations on your login.
      </p>
      <AcceptExistingLoginForm token={token} associationName={name} />
    </PageFrame>
  );
}
