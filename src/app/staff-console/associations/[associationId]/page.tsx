import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { formatInstant } from "@/lib/format";
import { siteOrigin } from "@/server/env";
import { getAssociationSetup, setupName } from "@/server/staff-console/associations";
import { staffServices } from "@/server/staff-console/runtime";
import { INVITATION_STATUS_NAMES, SITE_STATUS_NAMES, STAFF_TIME_ZONE } from "../../describe";
import { PageFrame } from "../../page-frame";
import { requireStaff } from "../../session";

export const metadata: Metadata = { title: "Association setup" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Props = {
  params: Promise<{ associationId: string }>;
  searchParams: Promise<{ created?: string }>;
};

/** One Association's setup facts, Managers and Manager invitations (D-063). */
export default async function AssociationSetupPage({ params, searchParams }: Props) {
  const staff = await requireStaff();
  const { associationId } = await params;
  const { created } = await searchParams;
  if (!UUID.test(associationId)) notFound();
  const services = staffServices();
  const association = await getAssociationSetup(services.database, associationId, services.clock.now());
  if (!association) notFound();
  const waiting = association.invitations.filter((invitation) => invitation.status !== "accepted");

  return (
    <PageFrame title={setupName(association)} staff={staff}>
      {created && (
        <p role="status" className="mb-8 rounded-md border-2 border-primary p-4">
          The Association is set up, and its first Manager has been sent an invitation.
        </p>
      )}

      <section aria-labelledby="facts-heading">
        <h2 id="facts-heading" className="mb-4 text-2xl font-semibold">
          Setup
        </h2>
        <dl className="grid max-w-3xl grid-cols-[minmax(10rem,auto)_1fr] gap-x-6 gap-y-3">
          <dt className="font-semibold">Legal name</dt>
          <dd>{association.legalName}</dd>
          <dt className="font-semibold">Display name</dt>
          <dd>{association.displayName ?? "Not set by a Manager yet"}</dd>
          <dt className="font-semibold">County</dt>
          <dd>{association.county}</dd>
          <dt className="font-semibold">Address</dt>
          <dd className="break-all">{new URL(siteOrigin(association.subdomain)).host}</dd>
          <dt className="font-semibold">Demo</dt>
          <dd>{association.demo ? "Yes: a demonstration, not a real association" : "No"}</dd>
          <dt className="font-semibold">Status</dt>
          <dd>{SITE_STATUS_NAMES[association.siteStatus]}</dd>
          <dt className="font-semibold">Set up</dt>
          <dd>{formatInstant(association.createdAt, STAFF_TIME_ZONE)}</dd>
        </dl>
      </section>

      <section aria-labelledby="managers-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="managers-heading" className="mb-4 text-2xl font-semibold">
          Managers
        </h2>
        {association.managers.length === 0 ? (
          <p>No Manager has accepted an invitation yet.</p>
        ) : (
          <ul className="space-y-2">
            {association.managers.map((manager) => (
              <li key={manager.personId}>
                <span className="font-semibold">{manager.name}</span>, {manager.email}
              </li>
            ))}
          </ul>
        )}

        {waiting.length > 0 && (
          <>
            <h3 className="mt-8 mb-3 text-xl font-semibold">Invitations</h3>
            <table className="w-full max-w-3xl border-collapse text-left">
              <caption className="sr-only">Manager invitations not yet accepted, newest first</caption>
              <thead>
                <tr className="border-b-2 border-foreground/60">
                  <th scope="col" className="py-2 pr-4">E-mail address</th>
                  <th scope="col" className="py-2 pr-4">Sent</th>
                  <th scope="col" className="py-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {waiting.map((invitation) => (
                  <tr key={invitation.id} className="border-b border-border align-top">
                    <th scope="row" className="py-3 pr-4 font-normal break-all">
                      {invitation.email}
                    </th>
                    <td className="py-3 pr-4">{formatInstant(invitation.invitedAt, STAFF_TIME_ZONE)}</td>
                    <td className="py-3">{INVITATION_STATUS_NAMES[invitation.status]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>
    </PageFrame>
  );
}
