import type { Metadata } from "next";

import { ResetPasswordForm } from "../../forms";
import { PageFrame } from "../../page-frame";

export const metadata: Metadata = { title: "Choose a new password" };

export default async function ResetPassword({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <PageFrame title="Choose a new password">
      <ResetPasswordForm token={token} />
    </PageFrame>
  );
}
