import { getFileStore } from "@/server/files/runtime";
import { managedAssociations } from "@/server/people/invitations";
import { peopleServices } from "@/server/people/runtime";
import { exportRecords } from "@/server/records-export/export";
import { zipStream } from "@/server/records-export/zip";
import { currentPerson } from "../../../session";

/**
 * The full records export, for a Manager of the Association (D-073), as a ZIP
 * streamed file by file. A POST, so that every export is one the Manager asked
 * for: each is logged, saying whether it includes owners' e-mail addresses and
 * telephone numbers (D-061). The session cookie is SameSite=Lax, so another
 * site's form can't make one.
 */
export async function POST(request: Request, { params }: { params: Promise<{ associationId: string }> }) {
  const { associationId } = await params;
  const person = await currentPerson();
  const services = peopleServices();
  if (
    !person?.twoFactorEnabled ||
    !(await managedAssociations(services.database, person.id)).some((a) => a.id === associationId)
  ) {
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "private, no-store" } });
  }
  const form = await request.formData();
  const { fileName, documents, files } = await services.run(
    exportRecords,
    { kind: "manager", id: person.id, name: person.name },
    { associationId, includeContacts: form.get("includeContacts") === "on" },
  );

  const store = getFileStore();
  const encoder = new TextEncoder();
  const archive = zipStream(
    [
      ...documents.map((document) => ({ path: document.path, content: encoder.encode(document.text), compress: true })),
      ...files.map((file) => ({ path: file.path, content: () => store.readKept(file.storageKey) })),
    ],
    { modified: services.clock.now() },
  );
  return new Response(archive, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
