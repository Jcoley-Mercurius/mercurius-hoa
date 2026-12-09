import Link from "next/link";

import { signOutAction } from "./actions";
import type { SignedInStaff } from "@/server/staff-console/services";

/**
 * The frame of every Staff Console page (D-114, D-119): its own name in the
 * header, and once a staff member is signed in, its screens and sign-out.
 */
export function PageFrame({
  title,
  staff,
  children,
}: {
  title: string;
  /** The signed-in staff member; omitted on sign-in and enrolment. */
  staff?: SignedInStaff;
  children: React.ReactNode;
}) {
  return (
    <>
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <p className="text-lg font-semibold">
            {staff ? (
              <Link href="/" className="no-underline">
                Mercurius HOA Staff Console
              </Link>
            ) : (
              "Mercurius HOA Staff Console"
            )}
          </p>
          {staff && (
            <div className="flex flex-wrap items-center gap-6">
              <nav aria-label="Staff Console">
                <ul className="flex flex-wrap gap-6">
                  <li>
                    <Link href="/" prefetch={false}>
                      Associations
                    </Link>
                  </li>
                  <li>
                    <Link href="/referral-requests" prefetch={false}>
                      Referral Requests
                    </Link>
                  </li>
                  <li>
                    <Link href="/vendors" prefetch={false}>
                      Vendors
                    </Link>
                  </li>
                  <li>
                    <Link href="/referral-terms" prefetch={false}>
                      Referral Terms
                    </Link>
                  </li>
                  <li>
                    <Link href="/referral-fees" prefetch={false}>
                      Referral Fees
                    </Link>
                  </li>
                  <li>
                    <Link href="/staff" prefetch={false}>
                      Staff
                    </Link>
                  </li>
                </ul>
              </nav>
              <span>{staff.name}</span>
              <form action={signOutAction}>
                <button type="submit" className="underline underline-offset-4">
                  Sign out
                </button>
              </form>
            </div>
          )}
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-6 py-10">
        <h1 className="mb-6 text-3xl font-semibold">{title}</h1>
        {children}
      </main>
    </>
  );
}
