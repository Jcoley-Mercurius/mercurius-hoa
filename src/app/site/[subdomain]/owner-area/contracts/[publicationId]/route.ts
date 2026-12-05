import { redirect } from "next/navigation";

import { fileResponse } from "@/server/files/file-store";
import { getFileStore } from "@/server/files/runtime";
import { ownerContractFile } from "@/server/owner-area/contracts";
import { ownerAreaServices } from "@/server/people/runtime";
import { loadPublicSite } from "@/server/site/public-site";
import { currentVisitor } from "../../../owner-session";

const NOT_FOUND = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "private, no-store" } });

/**
 * A Published Contract document's posted copy, served only to Parcel Owners
 * with access, and only while its Contract is on the executory-contracts list
 * (D-047). The signed file itself is never served here unless it was the copy
 * Published.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ subdomain: string; publicationId: string }> },
) {
  const { subdomain, publicationId } = await params;
  const { database, clock } = ownerAreaServices();
  const site = await loadPublicSite(database, subdomain);
  if (!site) return NOT_FOUND();
  const visitor = await currentVisitor(site.associationId);
  if (visitor.kind === "signed-out") {
    redirect(`/sign-in?next=${encodeURIComponent(`/owner-area/contracts/${publicationId}`)}`);
  }
  if (visitor.kind !== "owner") return NOT_FOUND();

  const found = await ownerContractFile(database, getFileStore(), site.associationId, publicationId, clock.now());
  if (!found) return NOT_FOUND();
  return fileResponse(found.file, found.bytes, { cache: "private" });
}
