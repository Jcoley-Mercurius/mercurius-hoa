import type { Metadata } from "next";

import { SetUpDemoForm } from "../../forms";
import { PageFrame } from "../../page-frame";
import { requireStaff } from "../../session";

export const metadata: Metadata = { title: "Set up a demo Association" };

// The Heron Reach seed runs inside the form's action, and takes a minute or so.
export const maxDuration = 300;

/**
 * Staff set up a further demo from the Heron Reach seed at its own subdomain,
 * for a prospect, and invite its presenter as its Manager (D-150).
 */
export default async function NewDemo() {
  const staff = await requireStaff();
  return (
    <PageFrame title="Set up a demo Association" staff={staff}>
      <p className="mb-8 max-w-prose">
        A fresh copy of the Heron Reach demonstration, at its own address, with the same fictional Manager, owners and
        Vendors as every demo. Its Public Site and Owner Area are live at once, marked as a demonstration and hidden from search engines.
        The presenter is invited as its Manager and can reset it whenever they like.
      </p>
      <SetUpDemoForm />
    </PageFrame>
  );
}
