import type { Metadata } from "next";
import Link from "next/link";

import { describeNone } from "@/lib/association-documents";
import { CONDOMINIUM_LAUNCH_LINE_INFO } from "@/lib/condominium-launch-lines";
import { formatInstant } from "@/lib/format";
import type { SectionStatus } from "@/server/association-documents/section-status";
import { getLaunchChecklist, type LaunchChecklist } from "@/server/associations/launch-checklist";
import { getAssociationRecord, getDeparture } from "@/server/associations/queries";
import { siteOrigin } from "@/server/env";
import { peopleServices } from "@/server/people/runtime";
import { listReminders } from "@/server/reminders/queries";
import { requireManagerOf } from "../../session";
import type { ReminderDone } from "./reminder-actions";
import { NeedsAttention } from "./reminders";
import type { SiteDone } from "./site-actions";
import { LaunchSiteForm, TickCondominiumLaunchLineForm, TickLaunchContractsForm } from "./site-forms";

type Props = {
  params: Promise<{ associationId: string }>;
  searchParams: Promise<{ done?: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { association } = await requireManagerOf((await params).associationId);
  return { title: association.name };
}

const DONE: Record<SiteDone | ReminderDone, string> = {
  launched: "Launched. The Public Site and Owner Area are live.",
  offline: "Taken offline. The Public Site and Owner Area show nothing of the Association until a Manager launches them again.",
  no_action_needed: "Recorded No action needed, with your reason. It is cleared for every Manager.",
};

/**
 * Needs attention: the Workspace home for one Association, listing its open
 * Reminders (D-134). While the site isn't live the launch checklist heads it
 * (D-138). An Association that has left has nothing left to do.
 */
export default async function WorkspaceHome({ params, searchParams }: Props) {
  const { associationId } = await params;
  const { association } = await requireManagerOf(associationId);
  const { done } = await searchParams;
  const { database, clock } = peopleServices();
  const now = clock.now();
  const [checklist, record, departure, reminders] = await Promise.all([
    getLaunchChecklist(database, associationId, now),
    getAssociationRecord(database, associationId),
    getDeparture(database, associationId),
    listReminders(database, associationId, now),
  ]);
  const timeZone = record?.timeZone ?? "America/New_York";
  const doneMessage = done && Object.hasOwn(DONE, done) ? DONE[done as SiteDone | ReminderDone] : null;

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <h1 className="text-3xl font-semibold">{association.name}</h1>
      {doneMessage && (
        <p role="status" className="mt-6 rounded-md border-2 border-primary p-4">
          {doneMessage}
          {done === "launched" && record && (
            <>
              {" "}
              <a href={siteOrigin(record.subdomain)} target="_blank" rel="noopener">
                View the homepage<span className="sr-only"> (opens in a new tab)</span>
              </a>
            </>
          )}
        </p>
      )}
      {checklist && checklist.siteStatus !== "live" && !departure && (
        <LaunchChecklistSection associationId={associationId} checklist={checklist} timeZone={timeZone} />
      )}
      {!departure && <NeedsAttention associationId={associationId} reminders={reminders} timeZone={timeZone} />}
    </main>
  );
}

function LaunchChecklistSection({
  associationId,
  checklist,
  timeZone,
}: {
  associationId: string;
  checklist: LaunchChecklist;
  timeZone: string;
}) {
  const base = `/associations/${associationId}`;
  const offline = checklist.siteStatus === "offline";
  const blocked = checklist.homepageMissing.length > 0;
  return (
    <>
      <section aria-labelledby="launch-checklist" className="mt-8">
        <h2 id="launch-checklist" className="mb-2 text-2xl font-semibold">
          Launch checklist
        </h2>
        <p className="mb-4 max-w-prose">
          {offline
            ? "The Public Site and Owner Area are offline. Bringing them back is a fresh launch."
            : "The Public Site and Owner Area stay offline until a Manager launches them."}{" "}
          Only the homepage must be filled in. Anything else still open here never stops a launch, but each gap is a
          document owners can&apos;t see yet.
        </p>
        <p className="mb-6 font-semibold">
          {checklist.gaps === 0 ? "Nothing is open." : checklist.gaps === 1 ? "1 line is open." : `${checklist.gaps} lines are open.`}
        </p>

        <h3 className="mb-2 text-xl font-semibold">Homepage</h3>
        {blocked ? (
          <p className="mb-6 font-semibold text-problem">
            Needed before launch: {checklist.homepageMissing.join(", ")}. <Link href={`${base}/homepage`}>Fill in the homepage</Link>
          </p>
        ) : (
          <p className="mb-6">
            Filled in. <Link href={`${base}/homepage`}>Check the homepage</Link>
          </p>
        )}

        <h3 className="mb-2 text-xl font-semibold">Association documents</h3>
        <p className="mb-4 max-w-prose text-muted-foreground">
          Each section {checklist.chapter === "718" ? "§ 718.111(12)(g)2" : "§ 720.303(4)(b)1"} requires on the website. Nothing can be published before launch, so a document
          uploaded and waiting to be published counts as ready: publish it straight after launch.
        </p>
        <table className="mb-6 w-full max-w-3xl border-collapse text-left">
          <caption className="sr-only">Each required section and how it will stand at launch</caption>
          <thead>
            <tr className="border-b-2 border-foreground/60">
              <th scope="col" className="py-2 pr-4">
                Section
              </th>
              <th scope="col" className="py-2">
                At launch
              </th>
            </tr>
          </thead>
          <tbody>
            {checklist.sections.map((line) => (
              <tr key={line.section} className="border-b border-border">
                <th scope="row" className="py-2 pr-4 font-normal">
                  <Link href={`${base}/documents#section-${line.section}`}>{line.heading}</Link>
                </th>
                <td className={isGap(line.status) ? "py-2 font-semibold text-problem" : "py-2"}>{describeStatus(line.status)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <h3 className="mb-2 text-xl font-semibold">Current contracts entered (including the management agreement)</h3>
        <p className="mb-2 max-w-prose">
          {checklist.contracts.entered === 0
            ? "No Contracts are entered yet."
            : checklist.contracts.entered === 1
              ? "1 Contract is entered."
              : `${checklist.contracts.entered} Contracts are entered.`}{" "}
          <Link href={`${base}/contracts`}>Contracts</Link>
        </p>
        {checklist.contracts.ticked ? (
          <p className="mb-6">
            Ticked by {checklist.contracts.ticked.recordedByName}, {formatInstant(checklist.contracts.ticked.recordedAt, timeZone)}.
          </p>
        ) : (
          <div className="mb-6">
            <p className="mb-3 max-w-prose font-semibold text-problem">
              Not ticked. Tick it once every current Contract is entered, the management agreement included.
            </p>
            <TickLaunchContractsForm associationId={associationId} />
          </div>
        )}

        {checklist.condominiumLines.map(({ line, ticked }) => (
          <div key={line}>
            <h3 className="mb-2 text-xl font-semibold">{CONDOMINIUM_LAUNCH_LINE_INFO[line].label}</h3>
            <p className="mb-2 max-w-prose text-muted-foreground">{CONDOMINIUM_LAUNCH_LINE_INFO[line].citation}</p>
            {ticked ? (
              <p className="mb-6">
                Ticked by {ticked.recordedByName}, {formatInstant(ticked.recordedAt, timeZone)}.
              </p>
            ) : (
              <div className="mb-6">
                <p className="mb-3 max-w-prose font-semibold text-problem">Not ticked.</p>
                <TickCondominiumLaunchLineForm associationId={associationId} line={line} />
              </div>
            )}
          </div>
        ))}

        <h3 className="mb-2 text-xl font-semibold">Previous website</h3>
        <p className="mb-6 max-w-prose">
          {checklist.previousWebsite === null
            ? "Recorded when you launch, below."
            : checklist.previousWebsite === "none"
              ? "None was recorded at the last launch."
              : `${checklist.previousWebsite}, recorded at the last launch.`}
        </p>
      </section>

      <section aria-labelledby="launch-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="launch-heading" className="mb-4 text-2xl font-semibold">
          {offline ? "Bring the site back online" : "Launch"}
        </h2>
        {blocked ? (
          <p className="max-w-prose">
            The site can launch once the homepage has the name on the website and the Management Firm&apos;s name with a
            telephone or e-mail. <Link href={`${base}/homepage`}>Fill in the homepage</Link>
          </p>
        ) : (
          <LaunchSiteForm associationId={associationId} relaunch={offline} />
        )}
      </section>
    </>
  );
}

function isGap(status: SectionStatus): boolean {
  return status.kind === "missing" || status.kind === "out_of_date";
}

function describeStatus(status: SectionStatus): string {
  switch (status.kind) {
    case "posted":
      return "Ready";
    case "none_as_of":
      return describeNone({ answer: status.answer, asOf: status.date, reason: status.reason });
    case "missing":
      return status.reason ? `Missing: ${status.reason}` : "Missing";
    case "out_of_date":
      return `Out of date: ${status.reason}`;
  }
}
