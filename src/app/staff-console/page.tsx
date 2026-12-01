import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Staff Console · Mercurius HOA",
  robots: { index: false, follow: false },
};

// The Staff Console's own address (D-119). Staff sign-in arrives with ticket 03.
export default function StaffConsole() {
  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <h1 className="text-3xl font-semibold">Mercurius HOA Staff Console</h1>
      <p className="mt-4 text-muted-foreground">Sign-in for Mercurius Staff is not available yet.</p>
    </main>
  );
}
