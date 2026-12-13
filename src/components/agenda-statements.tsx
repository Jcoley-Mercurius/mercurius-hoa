import { agendaStatements, type AgendaItemMarks } from "@/lib/agenda";
import type { Words } from "@/lib/words";

/** The statements an Agenda Item prints on its Notice (D-076), one per line under its title. */
export function AgendaStatements({ item, words }: { item: AgendaItemMarks; words: Words }) {
  const statements = agendaStatements(item, words);
  if (statements.length === 0) return null;
  return (
    <ul className="mt-1 space-y-1">
      {statements.map((statement) => (
        <li key={statement.label} className="whitespace-pre-line">
          <strong>{statement.label}:</strong> {statement.text}
        </li>
      ))}
    </ul>
  );
}
