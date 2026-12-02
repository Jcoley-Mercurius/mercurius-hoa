import { fileResponse } from "@/server/files/file-store";
import { getFileStore } from "@/server/files/runtime";
import { managedAssociations } from "@/server/people/invitations";
import { peopleServices } from "@/server/people/runtime";
import { currentPerson } from "../../../../session";

const NOT_FOUND = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "private, no-store" } });

/** A file kept for an Association, served only to its signed-in Managers (D-123). */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ associationId: string; fileId: string }> },
) {
  const { associationId, fileId } = await params;
  const person = await currentPerson();
  if (!person?.twoFactorEnabled) return NOT_FOUND();
  const { database } = peopleServices();
  if (!(await managedAssociations(database, person.id)).some((a) => a.id === associationId)) return NOT_FOUND();

  const found = await database.inAssociation(associationId, (tx) => getFileStore().read(tx, fileId));
  if (!found) return NOT_FOUND();
  return fileResponse(found.file, found.bytes, { cache: "private" });
}
