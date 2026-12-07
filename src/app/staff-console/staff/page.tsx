import type { Metadata } from "next";

import { staffServices } from "@/server/staff-console/runtime";
import { listStaffMembers } from "@/server/staff-console/staff-members";
import { ResetSecondFactorForm } from "../forms";
import { PageFrame } from "../page-frame";
import { requireStaff } from "../session";

export const metadata: Metadata = { title: "Staff" };

/**
 * Mercurius Staff, and resetting a lost second factor (D-126): only another
 * staff member may reset one, never the person themselves.
 */
export default async function Staff() {
  const staff = await requireStaff();
  const members = await listStaffMembers(staffServices());

  return (
    <PageFrame title="Staff" staff={staff}>
      <p className="mb-8 max-w-prose">
        If a colleague loses their authenticator app, confirm it is them by phone first. Resetting removes their
        authenticator and backup codes and signs them out; they set up a new one at their next sign-in. Each reset is
        logged.
      </p>
      <ul className="space-y-6">
        {members.map((member) => (
          <li key={member.id} className="border-l-4 border-border pl-4">
            <p>
              <span className="font-semibold">{member.name}</span>, {member.email}
            </p>
            <p className="mt-1 text-muted-foreground">
              {member.signInDisabled
                ? "Fictional staff actor for demonstrations: can't sign in"
                : member.twoFactorEnabled
                  ? "Authenticator app set up"
                  : "Sets up an authenticator app at next sign-in"}
            </p>
            {member.id === staff.id ? (
              <p className="mt-2">This is you. Another staff member can reset your second factor.</p>
            ) : (
              !member.signInDisabled &&
              member.twoFactorEnabled && (
                <div className="mt-3">
                  <ResetSecondFactorForm memberId={member.id} name={member.name} />
                </div>
              )
            )}
          </li>
        ))}
      </ul>
    </PageFrame>
  );
}
