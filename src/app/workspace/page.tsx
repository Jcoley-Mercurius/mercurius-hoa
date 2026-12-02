import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { PageFrame } from "./page-frame";
import { currentManager } from "./session";
import { SignOutButton } from "./sign-out-button";

export const metadata: Metadata = { title: "Choose an Association" };

/**
 * After sign-in: the Association picker (D-068). Every Workspace screen covers
 * one Association, so a Manager of one goes straight to it.
 */
export default async function AssociationPicker() {
  const { person, associations } = await currentManager();
  if (associations.length === 1) redirect(`/associations/${associations[0]!.id}`);

  return (
    <PageFrame title="Choose an Association">
      {associations.length === 0 ? (
        <p className="max-w-prose">
          {person.name}, you aren&apos;t a Manager of any Association yet. When you accept an invitation, it will appear
          here.
        </p>
      ) : (
        <nav aria-label="Your Associations">
          <ul className="space-y-3">
            {associations.map((association) => (
              <li key={association.id}>
                <Link href={`/associations/${association.id}`} className="text-xl font-semibold">
                  {association.name}
                </Link>
                {association.demo && <span className="ml-2 text-muted-foreground">(demonstration)</span>}
              </li>
            ))}
          </ul>
        </nav>
      )}
      <div className="mt-10">
        <SignOutButton />
      </div>
    </PageFrame>
  );
}
