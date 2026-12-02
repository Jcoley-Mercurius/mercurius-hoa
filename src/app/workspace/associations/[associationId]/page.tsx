import type { Metadata } from "next";

import { requireManagerOf } from "../../session";

type Props = { params: Promise<{ associationId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { association } = await requireManagerOf((await params).associationId);
  return { title: association.name };
}

/** The Workspace home for one Association. Needs attention arrives with ticket 39. */
export default async function WorkspaceHome({ params }: Props) {
  const { association } = await requireManagerOf((await params).associationId);
  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <h1 className="text-3xl font-semibold">{association.name}</h1>
      <p className="mt-4 max-w-prose text-muted-foreground">
        This is the Workspace for {association.name}. What needs your attention will appear here.
      </p>
    </main>
  );
}
