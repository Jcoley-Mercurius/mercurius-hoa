import type { Metadata } from "next";
import { connection } from "next/server";

import { AccessibilityFooter } from "@/components/accessibility-footer";
import { workspaceOrigin } from "@/server/env";

export const metadata: Metadata = {
  title: { default: "Staff Console · Mercurius HOA", template: "%s · Mercurius HOA Staff Console" },
  robots: { index: false, follow: false },
};

/** Every Staff Console page links to the one Mercurius-wide Accessibility page, on the Workspace's address (D-162). */
export default async function StaffConsoleLayout({ children }: { children: React.ReactNode }) {
  // The Workspace's address comes from the running server's settings, not the build's.
  await connection();
  return (
    <>
      {children}
      <AccessibilityFooter href={`${workspaceOrigin()}/accessibility`} width="max-w-5xl" />
    </>
  );
}
