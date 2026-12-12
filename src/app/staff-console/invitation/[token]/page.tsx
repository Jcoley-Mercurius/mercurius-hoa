import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";

import { staffServices } from "@/server/staff-console/runtime";
import { NOT_OPEN, viewStaffInvitation } from "@/server/staff-console/staff-invitations";
import { AcceptStaffInvitationForm } from "../../forms";
import { PageFrame } from "../../page-frame";

export const metadata: Metadata = { title: "Accept your invitation" };

type Props = { params: Promise<{ token: string }> };

const CLOSED_TITLE = {
  accepted: "This invitation has been accepted",
  withdrawn: "This invitation was withdrawn",
  replaced: "A newer invitation was sent",
  expired: "This invitation has expired",
} as const;

/** Where a staff invitation's link opens, on the Staff Console's own address (D-247). */
export default async function StaffInvitation({ params }: Props) {
  await connection();
  const { token } = await params;
  const invitation = await viewStaffInvitation(staffServices(), token);

  if (!invitation) {
    return (
      <PageFrame title="This invitation link isn't valid">
        <p className="max-w-prose">Check that you copied the whole link from the e-mail.</p>
      </PageFrame>
    );
  }
  if (invitation.status !== "open") {
    return (
      <PageFrame title={CLOSED_TITLE[invitation.status]}>
        <p className="max-w-prose">{NOT_OPEN[invitation.status]}</p>
        {invitation.status === "accepted" && (
          <p className="mt-6">
            <Link href="/sign-in">Sign in</Link>
          </p>
        )}
      </PageFrame>
    );
  }
  return (
    <PageFrame title="Join the Staff Console">
      <p className="mb-6 max-w-prose">
        {invitation.restores
          ? `Welcome back, ${invitation.name}. Choose a new password for your login as `
          : `Welcome, ${invitation.name}. Choose a password for your login as `}
        <strong>{invitation.email}</strong>. Then sign in and set up an authenticator app.
      </p>
      <AcceptStaffInvitationForm token={token} />
    </PageFrame>
  );
}
