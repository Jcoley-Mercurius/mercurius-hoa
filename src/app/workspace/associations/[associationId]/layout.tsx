import Link from "next/link";

import { formatInstant } from "@/lib/format";
import { getDeparture } from "@/server/associations/queries";
import { peopleServices } from "@/server/people/runtime";
import { listReminders, overdueCounts } from "@/server/reminders/queries";
import { requireManagerOf } from "../../session";
import { SignOutButton } from "../../sign-out-button";
import { WorkspaceNav } from "./nav";
import { describeCounts } from "./reminders";

type Props = { params: Promise<{ associationId: string }>; children: React.ReactNode };

/**
 * Every Workspace screen covers one Association, named in the header with a
 * switcher (D-068). The header counts its overdue and due-soon Reminders, and the
 * switcher shows only each other Association's overdue count: a pointer, not a
 * view across Associations (D-024, D-134).
 */
export default async function AssociationLayout({ params, children }: Props) {
  const { associationId } = await params;
  const { person, association, associations } = await requireManagerOf(associationId);
  const others = associations.filter((a) => a.id !== association.id);
  const { database, clock } = peopleServices();
  const now = clock.now();
  const [departure, reminders, othersOverdue] = await Promise.all([
    getDeparture(database, association.id),
    listReminders(database, association.id, now),
    overdueCounts(database, others.map((other) => other.id), now),
  ]);
  const counts = departure ? null : describeCounts(reminders);

  return (
    <>
      <header className="border-b border-border">
        {association.demo && (
          <p className="bg-notice px-6 py-2 text-center font-semibold text-notice-foreground">
            Demonstration: not a real association
          </p>
        )}
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <p className="text-lg font-semibold">
            <Link href={`/associations/${association.id}`} className="no-underline">
              {association.name}
            </Link>
          </p>
          <div className="flex flex-wrap items-center gap-6">
            {others.length > 0 && (
              <details className="relative">
                <summary className="cursor-pointer underline underline-offset-4">Switch Association</summary>
                <nav aria-label="Switch Association" className="absolute right-0 z-10 mt-2 w-72 rounded-md border border-border bg-background p-3 shadow">
                  <ul className="space-y-2">
                    {others.map((other) => {
                      const overdue = othersOverdue.get(other.id) ?? 0;
                      return (
                        <li key={other.id}>
                          <Link href={`/associations/${other.id}`}>{other.name}</Link>
                          {overdue > 0 && <span className="font-semibold text-problem">, {overdue} overdue</span>}
                        </li>
                      );
                    })}
                  </ul>
                </nav>
              </details>
            )}
            {counts && (
              <Link href={`/associations/${association.id}`} prefetch={false}>
                Needs attention: {counts}
              </Link>
            )}
            <span>{person.name}</span>
            <SignOutButton />
          </div>
        </div>
        <WorkspaceNav associationId={association.id} />
      </header>
      {departure && (
        <p role="status" className="mx-auto mt-6 max-w-5xl rounded-md border-2 border-foreground px-6 py-4">
          <strong>This Association left Mercurius HOA on {formatInstant(departure.leftAt, departure.timeZone)}.</strong>{" "}
          Its Public Site and Owner Area are offline and its records are kept read-only: you can read and export them,
          but nothing can be changed.
        </p>
      )}
      {children}
    </>
  );
}
