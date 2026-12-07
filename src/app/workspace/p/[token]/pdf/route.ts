import { sharedBoardPacketFile } from "@/server/board-packets/sending";
import { fileResponse } from "@/server/files/file-store";
import { getFileStore } from "@/server/files/runtime";
import { peopleServices } from "@/server/people/runtime";

/**
 * A share link's frozen PDF (D-055, D-127), to view in the browser or, with
 * `?download`, to save. Checked against the database as the link is, so it
 * stops when the link expires or is turned off; the open was counted by the
 * link's page.
 */
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const { database, clock } = peopleServices();
  const found = await sharedBoardPacketFile(database, getFileStore(), token, clock.now());
  if (!found) {
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "private, no-store" } });
  }
  const response = fileResponse(found.file, found.bytes, { cache: "private" });
  if (new URL(request.url).searchParams.has("download")) {
    response.headers.set(
      "Content-Disposition",
      response.headers.get("Content-Disposition")!.replace(/^inline/, "attachment"),
    );
  }
  return response;
}
