import { agendaStatements, type AgendaItemMarks } from "@/lib/agenda";

/** The statements an Agenda Item prints on its Notice (D-076), one per line under its title. */
export function AgendaStatements({ item }: { item: AgendaItemMarks }) {
  const statements = agendaStatements(item);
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
