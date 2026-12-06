import { CommandRefused } from "@/server/commands/command";
import { downloadBoardPacket } from "@/server/board-packets/sending";
import { fileResponse } from "@/server/files/file-store";
import { managedAssociations } from "@/server/people/invitations";
import { peopleServices } from "@/server/people/runtime";
import { currentPerson } from "../../../../../session";

const NOT_FOUND = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "private, no-store" } });

/**
 * A Board Packet version's PDF, downloaded by a Manager of the Association to
 * send to the directors (D-055): the frozen file, unchanged, with the download
 * recorded as a send. A POST, so that every recorded send is one the Manager
 * asked for; the session cookie is SameSite=Lax, so another site's form can't
 * make one.
 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ associationId: string; boardPacketVersionId: string }> },
) {
  const { associationId, boardPacketVersionId } = await params;
  const person = await currentPerson();
  const services = peopleServices();
  if (
    !person?.twoFactorEnabled ||
    !(await managedAssociations(services.database, person.id)).some((a) => a.id === associationId)
  ) {
    return NOT_FOUND();
  }
  try {
    const { file, bytes } = await services.run(
      downloadBoardPacket,
      { kind: "manager", id: person.id, name: person.name },
      { associationId, boardPacketVersionId },
    );
    const response = fileResponse(file, bytes, { cache: "private" });
    response.headers.set(
      "Content-Disposition",
      response.headers.get("Content-Disposition")!.replace(/^inline/, "attachment"),
    );
    return response;
  } catch (error) {
    if (error instanceof CommandRefused) return NOT_FOUND();
    throw error;
  }
}
