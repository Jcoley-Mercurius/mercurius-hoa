import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { ownerContactsLaw } from "@/lib/association-documents";
import { formatInstant } from "@/lib/format";
import { formatDollars } from "@/lib/money";
import { wordsFor } from "@/lib/words";
import { fiscalYearMonths, fiscalYearOf } from "@/server/associations/fiscal-year";
import { parcelCountNotes, type WebsiteVoluntaryReason } from "@/server/associations/parcel-count";
import { getAssociationRecord, listAuditEntries } from "@/server/associations/queries";
import { peopleServices } from "@/server/people/runtime";
import { CheckboxField, SubmitButton } from "@/components/form";
import { requireManagerOf } from "../../../session";
import { ChangeHistory } from "../change-history";
import { ResetDemoForm } from "../demo-forms";
import {
  BudgetForm,
  DigestEmailForm,
  FiscalYearForm,
  NamesForm,
  NoticeSettingsForm,
  ParcelsForm,
  PlaceForm,
  RecordsSettingsForm,
} from "../record-forms";

type Props = { params: Promise<{ associationId: string }> };

export const metadata: Metadata = { title: "Association record" };

// A demo's reset runs the Heron Reach seed inside the form's action (D-157).
export const maxDuration = 300;

/** The Association record (D-069, D-070, D-079, D-089, D-094). */
export default async function AssociationRecordPage({ params }: Props) {
  const { associationId } = await params;
  await requireManagerOf(associationId);
  const { database, clock } = peopleServices();
  const record = await getAssociationRecord(database, associationId);
  if (!record) notFound();
  const entries = (await listAuditEntries(database, associationId)).reverse();
  const history = entries.filter((entry) => entry.command.startsWith("association.")).slice(0, 15);
  const exports = entries.filter((entry) => entry.command === "records.export").slice(0, 5);
  const lastReset = entries.find((entry) => entry.command === "association.reset_demo");

  const currentYear = fiscalYearOf(clock.now(), record.fiscalYearStartMonth, record.timeZone);
  const years = [...new Set([currentYear + 1, currentYear, currentYear - 1, currentYear - 2, ...record.budgets.map((b) => b.fiscalYear)])]
    .sort((a, b) => b - a)
    .map((year) => ({ value: String(year), label: `${year} (${fiscalYearMonths(year, record.fiscalYearStartMonth)})` }));
  const condominium = record.governingChapter === "718";
  const words = wordsFor(record.governingChapter);
  const notes = parcelCountNotes({
    governingChapter: record.governingChapter,
    containsTimeshareUnits: record.containsTimeshareUnits,
    declared: record.declaredParcelCount,
    onRoster: record.rosterParcelCount,
  });

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <h1 className="text-3xl font-semibold">Association record</h1>
      <p className="mt-4 max-w-prose">
        The facts deadlines and checks are worked out from. Each part saves on its own, and every change is recorded
        with who made it and when. The homepage&apos;s name, photo, description and Management Firm contact are on the{" "}
        <Link href={`/associations/${associationId}/homepage`}>Homepage</Link> screen.
      </p>

      <Section id="names" title="Legal name">
        <NamesForm associationId={associationId} legalName={record.legalName} />
      </Section>

      <Section id="place" title="County and time zone">
        <PlaceForm associationId={associationId} county={record.county} timeZone={record.timeZone} />
      </Section>

      <Section id="fiscal" title="Fiscal year and budget">
        <FiscalYearForm associationId={associationId} startMonth={record.fiscalYearStartMonth} />
        <h3 className="mt-6 text-xl font-semibold">Annual budget, including reserves</h3>
        {record.budgets.length === 0 ? (
          <p className="mt-2">No budget recorded yet.</p>
        ) : (
          <table className="mt-3 w-full max-w-3xl border-collapse text-left">
            <caption className="sr-only">Annual budget by fiscal year, newest first</caption>
            <thead>
              <tr className="border-b-2 border-foreground/60">
                <th scope="col" className="py-2 pr-4">Fiscal year</th>
                <th scope="col" className="py-2 pr-4">Budget</th>
                <th scope="col" className="py-2">Recorded</th>
              </tr>
            </thead>
            <tbody>
              {record.budgets.map((budget) => (
                <tr key={budget.fiscalYear} className="border-b border-border align-top">
                  <th scope="row" className="py-2 pr-4 font-normal">
                    {budget.fiscalYear}
                    <span className="block text-muted-foreground">
                      {fiscalYearMonths(budget.fiscalYear, record.fiscalYearStartMonth)}
                    </span>
                  </th>
                  <td className="py-2 pr-4 font-semibold">{formatDollars(budget.amountCents)}</td>
                  <td className="py-2">
                    {formatInstant(budget.recordedAt, record.timeZone)}
                    {budget.earlier.length > 0 && (
                      <details className="mt-1">
                        <summary className="cursor-pointer underline underline-offset-4">
                          Earlier figures ({budget.earlier.length})
                        </summary>
                        <ul className="mt-1 text-muted-foreground">
                          {budget.earlier.map((figure, i) => (
                            <li key={i}>
                              {formatDollars(figure.amountCents)}, recorded {formatInstant(figure.recordedAt, record.timeZone)}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="mt-6">
          <BudgetForm associationId={associationId} years={years} defaultYear={currentYear} />
        </div>
      </Section>

      <Section id="parcels" title={words.parcels}>
        <dl className="mb-4 grid max-w-md grid-cols-[auto_1fr] gap-x-6 gap-y-1">
          <dt className="font-semibold">Declared</dt>
          <dd>{record.declaredParcelCount ?? "Not entered"}</dd>
          <dt className="font-semibold">On the Roster</dt>
          <dd>{record.rosterParcelCount ?? "No Roster yet"}</dd>
          {condominium && (
            <>
              <dt className="font-semibold">Timeshare units</dt>
              <dd>{record.containsTimeshareUnits ? "Yes" : "None"}</dd>
            </>
          )}
        </dl>
        {notes.map((note) =>
          note.kind === "roster_differs" ? (
            <p key={note.kind} className="mb-4 max-w-prose rounded-md bg-notice p-4 text-notice-foreground">
              <strong>The counts differ.</strong> The Roster has {note.onRoster} {words.parcels.toLowerCase()}; the declared count is{" "}
              {note.declared}. Check the Roster or the declared count. Nothing is held up meanwhile.
            </p>
          ) : (
            <p key={note.kind} className="mb-4 max-w-prose rounded-md border-2 border-border p-4">
              {websiteVoluntaryText(note.reasons)} Everything works the same.
            </p>
          ),
        )}
        <ParcelsForm
          associationId={associationId}
          declared={record.declaredParcelCount}
          containsTimeshareUnits={condominium ? record.containsTimeshareUnits : undefined}
          words={words}
        />
      </Section>

      <Section id="notices" title="Notice settings">
        <NoticeSettingsForm
          associationId={associationId}
          settings={{
            membersMeetingNoticeDays: record.membersMeetingNoticeDays,
            membersMeetingBylawsOwnRule: record.membersMeetingBylawsOwnRule,
            boardMeetingBylawsOwnRule: record.boardMeetingBylawsOwnRule,
            boardMeetingBylawsRuleSummary: record.boardMeetingBylawsRuleSummary,
            websiteNoticeRuleAdoptedOn: record.websiteNoticeRuleAdoptedOn,
          }}
          words={words}
        />
      </Section>

      <Section id="records" title="Records">
        <RecordsSettingsForm
          associationId={associationId}
          financialReportBylawsDate={record.financialReportBylawsDate}
          longerRetentionYears={record.longerRetentionYears}
        />
      </Section>

      <Section id="digest" title="Weekday e-mail">
        {record.demo ? (
          <p className="max-w-prose">A demo Association sends no weekday e-mail to its Managers.</p>
        ) : (
          <DigestEmailForm associationId={associationId} digestEmail={record.digestEmail} />
        )}
      </Section>

      <Section id="export" title="Records export">
        <p className="mb-4 max-w-prose">
          Everything the Association keeps here, so it never loses its Official Records: every Notice and each of its
          versions and affidavits, the Association documents, Contracts, Bid Requests and Bids, Board Packets, the
          Roster, the access history and the full log of changes, with every file. It downloads as a ZIP of CSVs and
          files. Owners&apos; e-mail addresses and telephone numbers are left out unless you include them, and every
          export is logged with whether it did.
        </p>
        <form method="post" action={`/associations/${associationId}/records-export`} aria-label="Download the records export">
          <CheckboxField
            name="includeContacts"
            label="Include owners' e-mail addresses and telephone numbers"
            hint={`From the Roster, the Owner Area invitations and the Access Requests. Keep the file private: they are not accessible to other owners (${ownerContactsLaw(words.chapter)}).`}
          />
          <SubmitButton>Download the records export</SubmitButton>
        </form>
        {exports.length > 0 && (
          <>
            <h3 className="mt-6 mb-3 text-xl font-semibold">Latest exports</h3>
            <ChangeHistory entries={exports} timeZone={record.timeZone} words={words} />
          </>
        )}
      </Section>

      {record.demo && (
        <Section id="demo" title="Demo">
          <p className="mb-4 max-w-prose">
            This is a demonstration made from the Heron Reach seed, dated from the moment it was made. Reset it to start
            the story again: a fresh copy takes over its address, and you and every other Manager who can sign in move
            to it. This copy is archived, where only Mercurius can see it. Manager invitations not yet accepted stay
            behind.
          </p>
          {lastReset && (
            <p className="mb-4 max-w-prose">
              Last reset {formatInstant(lastReset.occurredAt, record.timeZone)}, by {lastReset.actor.name}
              {lastReset.actor.kind === "staff" ? ", Mercurius Staff" : ""}.
            </p>
          )}
          <ResetDemoForm associationId={associationId} />
        </Section>
      )}

      <Section id="history" title="Recent changes">
        <ChangeHistory entries={history} timeZone={record.timeZone} words={words} />
      </Section>
    </main>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={`${id}-heading`} className="mt-12 border-t border-border pt-8">
      <h2 id={`${id}-heading`} className="mb-4 text-2xl font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

const VOLUNTARY_BECAUSE: Record<WebsiteVoluntaryReason, string> = {
  under_100_parcels: "fewer than 100 parcels",
  under_25_units: "fewer than 25 units",
  contains_timeshare_units: "timeshare units in the condominium",
};

/** Why the website is voluntary, with the statute that sets the threshold (D-271). */
function websiteVoluntaryText(reasons: WebsiteVoluntaryReason[]): string {
  const because = reasons.map((reason) => VOLUNTARY_BECAUSE[reason]).join(" and ");
  const statute = reasons.includes("under_100_parcels") ? "§ 720.303(4)(b)1" : "§ 718.111(12)(g)1";
  return `With ${because}, the website is voluntary for this Association (${statute}).`;
}
