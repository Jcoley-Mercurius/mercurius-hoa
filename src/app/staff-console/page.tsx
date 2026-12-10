import type { Metadata } from "next";
import Link from "next/link";

import { formatInstant } from "@/lib/format";
import { siteOrigin } from "@/server/env";
import { listAssociationSetups, setupName } from "@/server/staff-console/associations";
import { staffServices } from "@/server/staff-console/runtime";
import { setupStatusName, STAFF_TIME_ZONE } from "./describe";
import { PageFrame } from "./page-frame";
import { requireStaff } from "./session";

export const metadata: Metadata = { title: "Associations" };

/**
 * Every Association's setup facts (D-063): names, county, Managers, address,
 * demo flag and live status. Nothing else of an Association is readable here.
 * Demos archived by a reset are listed apart, and only here (D-157).
 */
export default async function Associations() {
  const staff = await requireStaff();
  const all = await listAssociationSetups(staffServices().database);
  const associations = all.filter((association) => !association.archive);
  const archived = all
    .filter((association) => association.archive)
    .sort((a, b) => b.archive!.archivedAt.getTime() - a.archive!.archivedAt.getTime());
  const names = new Map(all.map((association) => [association.id, setupName(association)]));

  return (
    <PageFrame title="Associations" staff={staff}>
      <p className="mb-8">
        <Link href="/associations/new" prefetch={false} className="text-lg font-semibold">
          Set up an Association
        </Link>
      </p>
      <p className="-mt-4 mb-8">
        <Link href="/associations/new-demo" prefetch={false}>
          Set up a demo Association for a prospect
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

      {archived.length > 0 && (
        <section aria-labelledby="archived-heading" className="mt-12 border-t border-border pt-8">
          <h2 id="archived-heading" className="mb-4 text-2xl font-semibold">
            Archived demos
          </h2>
          <p className="mb-6 max-w-prose">
            Demos replaced by a reset, newest first. Each is kept read-only and serves nothing at any address; no
            Manager sees it.
          </p>
          <table className="w-full border-collapse text-left">
            <caption className="sr-only">Archived demos, newest first</caption>
            <thead>
              <tr className="border-b-2 border-foreground/60">
                <th scope="col" className="py-2 pr-4">Demo</th>
                <th scope="col" className="py-2 pr-4">Was at</th>
                <th scope="col" className="py-2 pr-4">Archived</th>
                <th scope="col" className="py-2">Replaced by</th>
              </tr>
            </thead>
            <tbody>
              {archived.map((association) => {
                const archive = association.archive!;
                return (
                  <tr key={association.id} className="border-b border-border align-top">
                    <th scope="row" className="py-3 pr-4 font-normal">
                      <Link href={`/associations/${association.id}`} prefetch={false}>
                        {setupName(association)}
                      </Link>
                    </th>
                    <td className="py-3 pr-4 break-all">{new URL(siteOrigin(archive.fromSubdomain)).host}</td>
                    <td className="py-3 pr-4">
                      {formatInstant(archive.archivedAt, STAFF_TIME_ZONE)}, by {archive.by.name}
                      {archive.by.kind === "manager" ? " (Manager)" : ""}
                    </td>
                    <td className="py-3">
                      {archive.replacedBy ? (
                        <Link href={`/associations/${archive.replacedBy}`} prefetch={false}>
                          {names.get(archive.replacedBy) ?? "The fresh demo"}
                        </Link>
                      ) : (
                        "Nothing: a reset that didn't finish"
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
    </PageFrame>
  );
}
