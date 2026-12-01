import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Workspace · Mercurius HOA",
  robots: { index: false, follow: false },
};

// The Workspace's own address (D-119). Sign-in and the Association picker arrive with ticket 02.
export default function Workspace() {
  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <h1 className="text-3xl font-semibold">Mercurius HOA Workspace</h1>
      <p className="mt-4 text-muted-foreground">Sign-in for Managers is not available yet.</p>
    </main>
  );
}
