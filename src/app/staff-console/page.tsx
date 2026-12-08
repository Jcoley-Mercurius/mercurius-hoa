import type { Metadata } from "next";
import Link from "next/link";

import { siteOrigin } from "@/server/env";
import { listAssociationSetups, setupName } from "@/server/staff-console/associations";
import { staffServices } from "@/server/staff-console/runtime";
import { setupStatusName } from "./describe";
import { PageFrame } from "./page-frame";
import { requireStaff } from "./session";

export const metadata: Metadata = { title: "Associations" };

/**
 * Every Association's setup facts (D-063): names, county, Managers, address,
 * demo flag and live status. Nothing else of an Association is readable here.
 */
export default async function Associations() {
  const staff = await requireStaff();
  const associations = await listAssociationSetups(staffServices().database);

  return (
    <PageFrame title="Associations" staff={staff}>
      <p className="mb-8">
        <Link href="/associations/new" prefetch={false} className="text-lg font-semibold">
          Set up an Association
        </Link>
      </p>
      {associations.length === 0 ? (
        <p>No Associations yet.</p>
      ) : (
        <table className="w-full border-collapse text-left">
          <caption className="sr-only">Associations, by name</caption>
          <thead>
            <tr className="border-b-2 border-foreground/60">
              <th scope="col" className="py-2 pr-4">Association</th>
              <th scope="col" className="py-2 pr-4">County</th>
              <th scope="col" className="py-2 pr-4">Address</th>
              <th scope="col" className="py-2 pr-4">Managers</th>
              <th scope="col" className="py-2">Status</th>
            </tr>
          </thead>
          <tbody>
            {associations.map((association) => (
              <tr key={association.id} className="border-b border-border align-top">
                <th scope="row" className="py-3 pr-4 font-normal">
                  <Link href={`/associations/${association.id}`} prefetch={false}>
                    {setupName(association)}
                  </Link>
                  {association.demo && <span className="mt-1 block text-muted-foreground">Demo</span>}
                </th>
                <td className="py-3 pr-4">{association.county}</td>
                <td className="py-3 pr-4 break-all">
                  {new URL(siteOrigin(association.subdomain)).host}
                  {association.ownDomain && <span className="block">{association.ownDomain.domain}</span>}
                </td>
                <td className="py-3 pr-4">
                  {association.managers.length === 0
                    ? "None yet"
                    : association.managers.map((manager) => manager.name).join(", ")}
                </td>
                <td className="py-3">{setupStatusName(association)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </PageFrame>
  );
}
