import { redirect } from "next/navigation";

import { fileResponse } from "@/server/files/file-store";
import { getFileStore } from "@/server/files/runtime";
import { ownerMeetingDocumentFile } from "@/server/owner-area/meeting-documents";
import { ownerAreaServices } from "@/server/people/runtime";
import { loadPublicSite } from "@/server/site/public-site";
import { currentVisitor } from "../../../owner-session";

const NOT_FOUND = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "private, no-store" } });

/**
 * A posted meeting document, served only to Parcel Owners with access, on every
 * request (D-060, D-119), and only while it is shown: Published, still on its
 * item, and its Notice still on the Notices Page (D-080). Packet-only and
 * closed-session documents are never served here.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ subdomain: string; documentVersionId: string }> },
) {
  const { subdomain, documentVersionId } = await params;
  const { database, clock } = ownerAreaServices();
  const site = await loadPublicSite(database, subdomain);
  if (!site) return NOT_FOUND();
  const visitor = await currentVisitor(site.associationId);
  if (visitor.kind === "signed-out") {
    redirect(`/sign-in?next=${encodeURIComponent(`/owner-area/meetings/${documentVersionId}`)}`);
  }
  if (visitor.kind !== "owner") return NOT_FOUND();

  const found = await ownerMeetingDocumentFile(database, getFileStore(), site.associationId, documentVersionId, clock.now());
  if (!found) return NOT_FOUND();
  return fileResponse(found.file, found.bytes, { cache: "private" });
}
