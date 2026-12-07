import { CommandRefused, type Command } from "@/server/commands/command";
import type { ExportedPdf } from "@/server/notices/exports";
import { managedAssociations } from "@/server/people/invitations";
import { peopleServices } from "@/server/people/runtime";
import { currentPerson } from "../../../session";

const NOT_FOUND = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "private, no-store" } });

/**
 * Runs one of a published Notice's logged exports (D-079) for a Manager of the
 * Association and hands back the PDF as a download. Only from a POST, so every
 * logged export is one the Manager asked for; the session cookie is
 * SameSite=Lax, so another site's form can't make one.
 */
export async function pdfExport<Input extends { associationId: string }>(
  command: Command<Input, ExportedPdf>,
  input: Input,
): Promise<Response> {
  const person = await currentPerson();
  const services = peopleServices();
  if (
    !person?.twoFactorEnabled ||
    !(await managedAssociations(services.database, person.id)).some((a) => a.id === input.associationId)
  ) {
    return NOT_FOUND();
  }
  try {
    const { bytes, fileName } = await services.run(command, { kind: "manager", id: person.id, name: person.name }, input);
    return new Response(Buffer.from(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${fileName.replace(/["\\\r\n]/g, "")}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof CommandRefused) return NOT_FOUND();
    throw error;
  }
}
