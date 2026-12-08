import { fileResponse } from "@/server/files/file-store";
import { currentRequest } from "@/server/people/runtime";
import { openSharedDocument } from "@/server/staff-console/referral-requests";
import { staffServices } from "@/server/staff-console/runtime";
import { signedInStaff } from "@/server/staff-console/services";

const NOT_FOUND = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "private, no-store" } });

/**
 * A scope document the Manager shared on a Referral Request (D-103), served only
 * to signed-in staff with a second factor, and logged as Mercurius activity (D-114).
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ referralRequestId: string; documentId: string }> },
) {
  const { referralRequestId, documentId } = await params;
  const services = staffServices();
  const staff = await signedInStaff(services, (await currentRequest()).headers);
  if (!staff?.twoFactorEnabled) return NOT_FOUND();

  const found = await openSharedDocument(services, staff, referralRequestId, documentId);
  if (!found) return NOT_FOUND();
  return fileResponse(found.file, found.bytes, { cache: "private" });
}
