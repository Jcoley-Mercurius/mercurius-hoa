import type { Metadata } from "next";

import { StaffForgotPasswordForm } from "../forms";
import { PageFrame } from "../page-frame";

export const metadata: Metadata = { title: "Reset your password" };

/** A staff member asks for a one-time link to choose a new password (D-246). */
export default function ForgotPassword() {
  return (
    <PageFrame title="Reset your password">
      <p className="mb-6 max-w-prose">
        We&apos;ll e-mail a link to your Mercurius address. You&apos;ll still need your authenticator app to sign in.
      </p>
      <StaffForgotPasswordForm />
    </PageFrame>
  );
}
