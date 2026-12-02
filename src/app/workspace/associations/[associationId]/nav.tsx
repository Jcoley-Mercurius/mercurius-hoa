"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** The Workspace screens for one Association, with the current one marked. */
export function WorkspaceNav({ associationId }: { associationId: string }) {
  const pathname = usePathname();
  const base = `/associations/${associationId}`;
  const links = [
    { href: base, label: "Needs attention" },
    { href: `${base}/record`, label: "Association record" },
    { href: `${base}/homepage`, label: "Homepage" },
  ];
  return (
    <nav aria-label="Workspace" className="border-t border-border">
      <ul className="mx-auto flex max-w-5xl flex-wrap gap-x-8 gap-y-2 px-6 py-3">
        {links.map((link) => {
          const current = pathname === link.href;
          return (
            <li key={link.href}>
              <Link
                href={link.href}
                // Every Workspace page is private and rendered per request; prefetching
                // them all from every page only adds load.
                prefetch={false}
                aria-current={current ? "page" : undefined}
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
