import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { formatInstant } from "@/lib/format";
import { getAssociationRecord } from "@/server/associations/queries";
import type { ManagerInvitationStatus } from "@/server/people/invitation-status";
import { listManagerInvitations } from "@/server/people/invitations";
import { getManagerTeam } from "@/server/people/manager-team";
import { peopleServices } from "@/server/people/runtime";
import { requireManagerOf } from "../../../session";
import type { ManagersDone } from "./actions";
import { InviteManagerForm, RemoveManagerForm, ResendManagerInvitationForm } from "./forms";

export const metadata: Metadata = { title: "Managers" };

type Props = {
  params: Promise<{ associationId: string }>;
  searchParams: Promise<{ done?: string }>;
};

const DONE: Record<ManagersDone, string> = {
  invited: "The invitation is sent. It lasts 7 days.",
  resent: "A new link is sent. The old one no longer works.",
  removed: "Removed. They no longer have access to this Association.",
};

const STATUS: Record<Exclude<ManagerInvitationStatus, "accepted">, string> = {
  open: "Waiting",
  expired: "Expired",
  replaced: "Replaced by a newer invitation",
  withdrawn: "Withdrawn by a change of Management Firm",
};

/**
 * The Association's Managers (D-067, D-068): every Manager is equal. Any of them
 * may invite a colleague, or remove another with a logged reason, but never the
 * last. A change of Management Firm goes through Mercurius Staff instead.
 */
export default async function ManagersPage({ params, searchParams }: Props) {
  const { associationId } = await params;
  const { done } = await searchParams;
  const { person } = await requireManagerOf(associationId);
  const services = peopleServices();
  const record = await getAssociationRecord(services.database, associationId);
  if (!record) notFound();
  const [team, invitations] = await Promise.all([
    getManagerTeam(services.database, associationId),
    listManagerInvitations(services.database, associationId, services.clock.now()),
  ]);
  // Only the latest invitation to each address matters; older ones were replaced.
  const waiting = invitations.filter(
    (invitation): invitation is typeof invitation & { status: keyof typeof STATUS } =>
      invitation.status !== "accepted" && invitation.status !== "replaced",
  );
  const canSignIn = team.managers.filter((manager) => !manager.signInDisabled);
  const doneMessage = done && Object.hasOwn(DONE, done) ? DONE[done as ManagersDone] : null;
  const timeZone = record.timeZone;

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <h1 className="text-3xl font-semibold">Managers</h1>
      <p className="mt-4 mb-8 max-w-prose">
        Every Manager of this Association is equal. Any of you may invite a colleague, or remove one with a reason,
        but the last Manager can&apos;t be removed. If the Association changes its Management Firm, a director writes
        to Mercurius, who remove the outgoing Managers and invite the incoming one.
      </p>
      {doneMessage && (
        <p role="status" className="mb-8 rounded-md border-2 border-primary p-4">
          {doneMessage}
        </p>
      )}

      <section aria-labelledby="current-heading">
        <h2 id="current-heading" className="mb-4 text-2xl font-semibold">
          Current Managers
        </h2>
        <ul className="space-y-6">
          {team.managers.map((manager) => {
            const last = canSignIn.length === 1 && canSignIn[0]!.personId === manager.personId;
            return (
              <li key={manager.roleId} className="border-l-4 border-border pl-4">
                <p>
                  <span className="font-semibold">{manager.name}</span>, {manager.email}
                  {manager.personId === person.id && " (you)"}
                </p>
                <p className="mt-1 text-muted-foreground">
                  {manager.signInDisabled
                    ? "Fictional Manager for the demonstration: can't sign in"
                    : `Manager since ${formatInstant(manager.grantedAt, timeZone)}`}
                </p>
                {manager.personId === person.id ? null : last ? (
                  <p className="mt-2">The last Manager who can sign in, so they can&apos;t be removed.</p>
                ) : (
                  <details className="mt-3">
                    <summary className="cursor-pointer font-semibold">Remove {manager.name}</summary>
                    <div className="mt-4">
                      <RemoveManagerForm associationId={associationId} personId={manager.personId} name={manager.name} />
                    </div>
                  </details>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="invite-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="invite-heading" className="mb-4 text-2xl font-semibold">
          Invite a colleague
        </h2>
        <InviteManagerForm associationId={associationId} />

        {waiting.length > 0 && (
          <>
            <h3 className="mt-8 mb-3 text-xl font-semibold">Invitations not yet accepted</h3>
            <table className="w-full max-w-3xl border-collapse text-left">
              <caption className="sr-only">Manager invitations not yet accepted, newest first</caption>
              <thead>
                <tr className="border-b-2 border-foreground/60">
                  <th scope="col" className="py-2 pr-4">E-mail address</th>
                  <th scope="col" className="py-2 pr-4">Sent</th>
                  <th scope="col" className="py-2 pr-4">Status</th>
                  <th scope="col" className="py-2">
                    <span className="sr-only">Action</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {waiting.map((invitation) => (
                  <tr key={invitation.id} className="border-b border-border align-top">
                    <th scope="row" className="py-3 pr-4 font-normal break-all">
                      {invitation.email}
                    </th>
                    <td className="py-3 pr-4">{formatInstant(invitation.invitedAt, timeZone)}</td>
                    <td className="py-3 pr-4">{STATUS[invitation.status]}</td>
                    <td className="py-3">
                      <ResendManagerInvitationForm associationId={associationId} invitationId={invitation.id} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>

      {team.removed.length > 0 && (
        <section aria-labelledby="removed-heading" className="mt-12 border-t border-border pt-8">
          <h2 id="removed-heading" className="mb-4 text-2xl font-semibold">
            Removed Managers
          </h2>
          <ul className="space-y-3">
            {team.removed.map((removed, i) => (
              <li key={i} className="border-l-4 border-border pl-4">
                <p>
                  <span className="font-semibold">{removed.name}</span>, {removed.email}
                </p>
                <p className="text-muted-foreground">
                  Removed {formatInstant(removed.removedAt, timeZone)}
                  {removed.byFirmChange ? " by Mercurius Staff" : ""}: {removed.reason}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
