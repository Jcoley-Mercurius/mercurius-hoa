import { currentRequest } from "@/server/people/runtime";
import { exportReferralFees } from "@/server/staff-console/referral-fees";
import { staffServices } from "@/server/staff-console/runtime";
import { signedInStaff } from "@/server/staff-console/services";

/**
 * The Referral Fee ledger as a CSV for Mercurius finance (D-113), served only to
 * signed-in staff with a second factor. Demo entries are left out (D-152).
 */
export async function GET() {
  const services = staffServices();
  const staff = await signedInStaff(services, (await currentRequest()).headers);
  if (!staff?.twoFactorEnabled) {
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "private, no-store" } });
  }
  const { csv, fileName } = await exportReferralFees(services);
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
