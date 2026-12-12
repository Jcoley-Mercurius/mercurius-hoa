import { fileResponse } from "@/server/files/file-store";
import { currentRequest } from "@/server/people/runtime";
import { openReferralBidFile } from "@/server/staff-console/referral-requests";
import { staffServices } from "@/server/staff-console/runtime";
import { signedInStaff } from "@/server/staff-console/services";

const NOT_FOUND = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "private, no-store" } });

/**
 * The original file of one version of staff's own Referral's Bid (D-244), served
 * only to signed-in staff with a second factor, never cached, and logged as
 * Mercurius activity (D-114). Never another Candidate's.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ bidVersionId: string }> }) {
  const { bidVersionId } = await params;
  const services = staffServices();
  const staff = await signedInStaff(services, (await currentRequest()).headers);
  if (!staff?.twoFactorEnabled) return NOT_FOUND();

  const found = await openReferralBidFile(services, staff, bidVersionId);
  if (!found) return NOT_FOUND();
  return fileResponse(found.file, found.bytes, { cache: "private" });
}
