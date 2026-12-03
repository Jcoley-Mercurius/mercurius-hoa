import { exportRoster } from "@/server/roster/commands";
import { managedAssociations } from "@/server/people/invitations";
import { peopleServices } from "@/server/people/runtime";
import { currentPerson } from "../../../../session";

/**
 * The Roster export, for a Manager of the Association (D-061). A POST, so that
 * every export is one the Manager asked for: each is logged, saying whether it
 * includes e-mail and telephone. The session cookie is SameSite=Lax, so another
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
  const { csv, fileName } = await services.run(
    exportRoster,
    { kind: "manager", id: person.id, name: person.name },
    { associationId, includeContacts: form.get("includeContacts") === "on" },
  );
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
