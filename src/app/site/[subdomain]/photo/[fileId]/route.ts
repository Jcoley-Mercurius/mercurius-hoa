import { getDatabase } from "@/server/db/database";
import { fileResponse } from "@/server/files/file-store";
import { getFileStore } from "@/server/files/runtime";
import { loadPublicPhoto } from "@/server/site/public-site";

/** The homepage photo (D-066), served only while it is the live site's current photo. */
export async function GET(_request: Request, { params }: { params: Promise<{ subdomain: string; fileId: string }> }) {
  const { subdomain, fileId } = await params;
  const photo = await loadPublicPhoto(getDatabase(), getFileStore(), subdomain, fileId);
  if (!photo) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  return fileResponse(photo.file, photo.bytes, { cache: "public" });
}
