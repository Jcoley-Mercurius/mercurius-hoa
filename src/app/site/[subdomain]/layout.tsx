import type { Metadata } from "next";
import Link from "next/link";

import { AccessibilityFooter } from "@/components/accessibility-footer";
import { publicSite } from "./load";

type Props = { params: Promise<{ subdomain: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const site = await publicSite((await params).subdomain);
  return {
    title: { default: site.displayName, template: `%s · ${site.displayName}` },
    // A demo is hidden from search engines (D-072).
    robots: site.demo ? { index: false, follow: false } : undefined,
  };
}

export default async function PublicSiteLayout({ children, params }: Props & { children: React.ReactNode }) {
  const site = await publicSite((await params).subdomain);
  return (
    <>
      <header className="border-b border-border">
        {site.demo && (
          <p className="bg-notice px-6 py-2 text-center font-semibold text-notice-foreground">
            Demonstration: not a real association
          </p>
        )}
        <div className="mx-auto max-w-3xl px-6 py-4">
          <Link href="/" className="text-lg font-semibold no-underline">
            {site.displayName}
          </Link>
        </div>
      </header>
      {children}
      <AccessibilityFooter href="/accessibility" width="max-w-3xl" />
    </>
  );
}
