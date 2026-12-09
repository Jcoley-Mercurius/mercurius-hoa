import { fileResponse } from "@/server/files/file-store";
import { currentRequest } from "@/server/people/runtime";
import { staffServices } from "@/server/staff-console/runtime";
import { signedInStaff } from "@/server/staff-console/services";
import { openMercuriusFile } from "@/server/staff-console/vendors";

const NOT_FOUND = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "private, no-store" } });

/**
 * A Referral Terms document or a Vendor's signed acceptance (D-112), served only
 * to signed-in staff with a second factor. It belongs to no Association, so
 * opening it is not Mercurius activity.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ fileId: string }> }) {
  const { fileId } = await params;
  const services = staffServices();
  const staff = await signedInStaff(services, (await currentRequest()).headers);
  if (!staff?.twoFactorEnabled) return NOT_FOUND();

  const found = await openMercuriusFile(services, fileId);
  if (!found) return NOT_FOUND();
  return fileResponse(found.file, found.bytes, { cache: "private" });
}
