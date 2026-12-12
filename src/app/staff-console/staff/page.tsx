import type { Metadata } from "next";

import { formatInstant } from "@/lib/format";
import { staffServices } from "@/server/staff-console/runtime";
import { listPendingStaffInvitations } from "@/server/staff-console/staff-invitations";
import { listStaffMembers, removalRefusal } from "@/server/staff-console/staff-members";
import type { StaffDone } from "../actions";
import { STAFF_TIME_ZONE } from "../describe";
import {
  InviteStaffForm,
  RemoveStaffForm,
  ResendStaffInvitationForm,
  ResetSecondFactorForm,
  WithdrawStaffInvitationForm,
} from "../forms";
import { PageFrame } from "../page-frame";
import { requireStaff } from "../session";

export const metadata: Metadata = { title: "Staff" };

type Props = { searchParams: Promise<{ done?: string }> };

const DONE: Record<StaffDone, string> = {
  invited: "Invitation sent. It is listed below until it is accepted.",
  resent: "A new link was sent. The old one no longer works.",
  withdrawn: "Invitation withdrawn. Its link no longer works.",
  removed: "Removed. Their sign-in has stopped and they have been signed out. Their name stays on everything they did.",
};

/**
 * Mercurius Staff: resetting a lost second factor (D-126), and inviting and
 * removing colleagues (D-247). Only another staff member may reset or remove,
 * never the person themselves.
 */
export default async function Staff({ searchParams }: Props) {
  const staff = await requireStaff();
  const { done } = await searchParams;
  const services = staffServices();
  const [members, invitations] = await Promise.all([listStaffMembers(services), listPendingStaffInvitations(services)]);
  const current = members.filter((member) => !member.removal);
  const removed = members.filter((member) => member.removal);
  const doneMessage = done && Object.hasOwn(DONE, done) ? DONE[done as StaffDone] : null;

  return (
    <PageFrame title="Staff" staff={staff}>
      {doneMessage && (
        <p role="status" className="mb-8 rounded-md border-2 border-primary p-4">
          {doneMessage}
        </p>
      )}
      <p className="mb-8 max-w-prose">
        If a colleague loses their authenticator app, confirm it is them by phone first. Resetting removes their
        authenticator and backup codes and signs them out; they set up a new one at their next sign-in. Each reset,
        invitation and removal is logged.
      </p>
      <ul className="space-y-6">
        {current.map((member) => (
          <li key={member.id} className="border-l-4 border-border pl-4">
            <p>
              <span className="font-semibold">{member.name}</span>, {member.email}
            </p>
            <p className="mt-1 text-muted-foreground">
              {member.fictional
                ? "Fictional staff actor for demonstrations: can't sign in"
                : member.twoFactorEnabled
                  ? "Authenticator app set up"
                  : "Sets up an authenticator app at next sign-in"}
            </p>
            {member.id === staff.id ? (
              <p className="mt-2">This is you. Another staff member can reset your second factor.</p>
            ) : (
              !member.fictional && (
                <div className="mt-3 space-y-4">
                  {member.twoFactorEnabled && <ResetSecondFactorForm memberId={member.id} name={member.name} />}
                  {removalRefusal(staff, member, members) === null && (
                    <RemoveStaffForm memberId={member.id} name={member.name} />
                  )}
                </div>
              )
            )}
          </li>
        ))}
      </ul>

      <section aria-labelledby="invite" className="mt-12 max-w-prose">
        <h2 id="invite" className="mb-4 text-2xl font-semibold">
          Invite a staff member
        </h2>
        <p className="mb-6">
          They set a password from the link, then set up an authenticator app at their first sign-in. A removed staff
          member invited again at the same address gets their login back.
        </p>
        <InviteStaffForm />
      </section>

      <section aria-labelledby="invitations" className="mt-12">
        <h2 id="invitations" className="mb-4 text-2xl font-semibold">
          Waiting invitations
        </h2>
        {invitations.length === 0 ? (
          <p>None.</p>
        ) : (
          <ul className="space-y-6">
            {invitations.map((invitation) => (
              <li key={invitation.id} className="border-l-4 border-border pl-4">
                <p>
                  <span className="font-semibold">{invitation.name}</span>, {invitation.email}
                </p>
                <p className="mt-1 text-muted-foreground">
                  Invited by {invitation.invitedByName} on {formatInstant(invitation.invitedAt, STAFF_TIME_ZONE)}.{" "}
                  {invitation.status === "expired"
                    ? `Expired on ${formatInstant(invitation.expiresAt, STAFF_TIME_ZONE)}.`
                    : `The link expires on ${formatInstant(invitation.expiresAt, STAFF_TIME_ZONE)}.`}
                  {invitation.restores && " Accepting gives back the login they had before they were removed."}
                </p>
                <div className="mt-3 flex flex-wrap gap-4">
                  <ResendStaffInvitationForm invitationId={invitation.id} email={invitation.email} />
                  <WithdrawStaffInvitationForm invitationId={invitation.id} email={invitation.email} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {removed.length > 0 && (
        <section aria-labelledby="removed" className="mt-12">
          <h2 id="removed" className="mb-4 text-2xl font-semibold">
            Removed staff
          </h2>
          <p className="mb-6 max-w-prose">
            They can&apos;t sign in. Their logins are kept, so their names stay on everything they did.
          </p>
          <ul className="space-y-6">
            {removed.map((member) => (
              <li key={member.id} className="border-l-4 border-border pl-4">
                <p>
                  <span className="font-semibold">{member.name}</span>, {member.email}
                </p>
                <p className="mt-1 text-muted-foreground">
                  Removed on {formatInstant(member.removal!.removedAt, STAFF_TIME_ZONE)} by {member.removal!.byName}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </PageFrame>
  );
}
