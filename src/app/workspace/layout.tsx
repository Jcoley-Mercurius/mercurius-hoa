import type { Metadata } from "next";

import { AccessibilityFooter } from "@/components/accessibility-footer";

export const metadata: Metadata = {
  title: { default: "Workspace · Mercurius HOA", template: "%s · Mercurius HOA Workspace" },
  robots: { index: false, follow: false },
};

/** Every Workspace page, the share-link viewer included, links to the Mercurius-wide Accessibility page (D-162). */
export default function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {children}
      <AccessibilityFooter href="/accessibility" width="max-w-5xl" />
    </>
  );
}
