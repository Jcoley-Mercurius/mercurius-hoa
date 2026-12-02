import type { Metadata } from "next";

export const metadata: Metadata = {
  title: { default: "Workspace · Mercurius HOA", template: "%s · Mercurius HOA Workspace" },
  robots: { index: false, follow: false },
};

export default function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  return children;
}
