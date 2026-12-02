import type { Metadata } from "next";

import { ForgotPasswordForm } from "../forms";
import { PageFrame } from "../page-frame";

export const metadata: Metadata = { title: "Reset your password" };

export default function ForgotPassword() {
  return (
    <PageFrame title="Reset your password">
      <ForgotPasswordForm />
    </PageFrame>
  );
}
