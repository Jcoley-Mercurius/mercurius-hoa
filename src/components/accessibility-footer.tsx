import Link from "next/link";

/**
 * The footer of every page a surface serves: a link to its Accessibility page
 * (D-162). An Association's own page on its Public Site and Owner Area; the one
 * Mercurius-wide page from the Workspace, Staff Console and share-link viewer.
 */
export function AccessibilityFooter({ href, width }: { href: string; width: "max-w-2xl" | "max-w-3xl" | "max-w-5xl" }) {
  return (
    <footer className="mt-10 border-t border-border">
      <div className={`mx-auto ${width} px-6 py-6`}>
        <Link href={href} prefetch={false}>
          Accessibility
        </Link>
      </div>
    </footer>
  );
}
