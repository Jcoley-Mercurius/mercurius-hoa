import type { Metadata } from "next";

// Says nothing about any Association: an unknown address, and a site that hasn't
// launched or is offline, look the same (D-071).
export const metadata: Metadata = {
  title: "No website here",
  robots: { index: false, follow: false },
};

export default function NotFound() {
  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <h1 className="text-3xl font-semibold">No website here</h1>
      <p className="mt-4 text-muted-foreground">There is no website at this address.</p>
    </main>
  );
}
