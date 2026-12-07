import type { Metadata } from "next";

export const metadata: Metadata = {
  title: { default: "Staff Console · Mercurius HOA", template: "%s · Mercurius HOA Staff Console" },
  robots: { index: false, follow: false },
};

export default function StaffConsoleLayout({ children }: { children: React.ReactNode }) {
  return children;
}
