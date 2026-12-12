import type { Metadata } from "next";

import { StaffResetPasswordForm } from "../../forms";
import { PageFrame } from "../../page-frame";

export const metadata: Metadata = { title: "Choose a new password" };

/** Where a staff password-reset link opens (D-246). */
export default async function ResetPassword({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <PageFrame title="Choose a new password">
      <StaffResetPasswordForm token={token} />
    </PageFrame>
  );
}
