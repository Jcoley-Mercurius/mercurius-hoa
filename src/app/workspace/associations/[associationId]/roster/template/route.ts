import { managedAssociations } from "@/server/people/invitations";
import { peopleServices } from "@/server/people/runtime";
import { rosterTemplate } from "@/server/roster/roster-csv";
import { currentPerson, wordsOf } from "../../../../session";

/** The Roster CSV template: its header row in the chapter's words, for a Manager of the Association (D-056, D-257). */
export async function GET(_request: Request, { params }: { params: Promise<{ associationId: string }> }) {
  const { associationId } = await params;
  const person = await currentPerson();
  const { database } = peopleServices();
  if (!person?.twoFactorEnabled || !(await managedAssociations(database, person.id)).some((a) => a.id === associationId)) {
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "private, no-store" } });
  }
  return new Response(rosterTemplate(await wordsOf(associationId)), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="roster-template.csv"',
      "Cache-Control": "private, no-store",
    },
  });
}
