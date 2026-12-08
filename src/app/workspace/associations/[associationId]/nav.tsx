"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** The Workspace screens for one Association, with the current one marked. */
export function WorkspaceNav({ associationId }: { associationId: string }) {
  const pathname = usePathname();
  const base = `/associations/${associationId}`;
  const links: { href: string; label: string; within?: boolean }[] = [
    { href: base, label: "Needs attention" },
    { href: `${base}/record`, label: "Association record" },
    { href: `${base}/homepage`, label: "Homepage" },
    { href: `${base}/documents`, label: "Association documents", within: true },
    { href: `${base}/roster`, label: "Roster", within: true },
    { href: `${base}/access-requests`, label: "Access Requests", within: true },
    { href: `${base}/notices`, label: "Notices", within: true },
    { href: `${base}/contracts`, label: "Contracts", within: true },
    { href: `${base}/bid-requests`, label: "Bid Requests", within: true },
    { href: `${base}/managers`, label: "Managers" },
    { href: `${base}/mercurius-activity`, label: "Mercurius activity" },
  ];
  return (
    <nav aria-label="Workspace" className="border-t border-border">
      <ul className="mx-auto flex max-w-5xl flex-wrap gap-x-8 gap-y-2 px-6 py-3">
        {links.map((link) => {
          // A screen's own pages, such as one Notice, still mark it current.
          const current = pathname === link.href || (link.within === true && pathname.startsWith(`${link.href}/`));
          return (
            <li key={link.href}>
              <Link
                href={link.href}
                // Every Workspace page is private and rendered per request; prefetching
                // them all from every page only adds load.
                prefetch={false}
                aria-current={pathname === link.href ? "page" : current ? "true" : undefined}
                className={current ? "font-semibold no-underline" : undefined}
              >
                {link.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
