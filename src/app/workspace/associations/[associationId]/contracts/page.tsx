import type { Metadata } from "next";
import Link from "next/link";

import { sectionInfo } from "@/lib/association-documents";
import { formatCalendarDate } from "@/lib/format";
import { formatDollars } from "@/lib/money";
import { getAssociationRecord } from "@/server/associations/queries";
import { listContracts, type ContractStanding, type WorkspaceContract } from "@/server/contracts/queries";
import { peopleServices } from "@/server/people/runtime";
import { listReminders } from "@/server/reminders/queries";
import { remindersOn } from "@/server/reminders/reminders";
import type { GoverningChapter } from "@/server/associations/governing-chapter";
import { chapterOf, requireManagerOf, wordsOf } from "../../../session";
import { RecordReminders } from "../reminders";
import { TickLaunchContractsForm } from "../site-forms";
import { EnterContractForm } from "./forms";

type Props = { params: Promise<{ associationId: string }> };

export const metadata: Metadata = { title: "Contracts" };

const GROUPS: readonly { standing: ContractStanding; heading: string; empty: string }[] = [
  { standing: "current", heading: "On the list now", empty: "No current Contracts." },
  { standing: "upcoming", heading: "Not started yet", empty: "None." },
  { standing: "ended", heading: "Ended", empty: "None." },
];

/**
 * Every Contract (D-047, D-048, D-086, D-099): those on the Owner Area's
 * executory-contracts list today, those not started yet and those ended, each
 * with whether its document is published and any j or k flag, and a form to
 * enter one, with Save and add another (D-143). After launch, an unticked
 * "Current contracts entered" line (L1) heads the page with its tick (D-099, D-139).
 */
export default async function ContractsPage({ params }: Props) {
  const { associationId } = await params;
  await requireManagerOf(associationId);
  const { database, clock } = peopleServices();
  const now = clock.now();
  const [{ contracts }, record, reminders, words, chapter] = await Promise.all([
    listContracts(database, associationId, now),
    getAssociationRecord(database, associationId),
    listReminders(database, associationId, now),
    wordsOf(associationId),
    chapterOf(associationId),
  ]);
  const onList = remindersOn(reminders, { kind: "contracts", id: associationId });

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <h1 className="text-3xl font-semibold">Contracts</h1>
      <p className="mt-4 max-w-prose">
        Every contract under which the Association or its {words.parcelOwners} have an obligation: the management agreement,
        leases and Vendors&apos; contracts. Owners see each one on the list of current contracts from its start date to its
        end date, without any value. Its document is posted only if you publish it.
      </p>
      <RecordReminders associationId={associationId} reminders={onList} timeZone={record?.timeZone ?? "America/New_York"} />
      {onList.some((reminder) => reminder.code === "L1") && (
        <div className="mt-4">
          <TickLaunchContractsForm associationId={associationId} />
        </div>
      )}

      {GROUPS.map(({ standing, heading, empty }) => {
        const inGroup = contracts.filter((contract) => contract.standing === standing);
        if (standing !== "current" && inGroup.length === 0) return null;
        return (
          <section key={standing} aria-labelledby={`${standing}-heading`} className="mt-12 border-t border-border pt-8">
            <h2 id={`${standing}-heading`} className="mb-4 text-2xl font-semibold">
              {heading}
            </h2>
            {inGroup.length === 0 ? (
              <p>{empty}</p>
            ) : (
              <ContractTable associationId={associationId} chapter={chapter} contracts={inGroup} caption={heading} />
            )}
          </section>
        );
      })}

      <section aria-labelledby="enter-contract" className="mt-12 border-t border-border pt-8">
        <h2 id="enter-contract" className="mb-2 text-2xl font-semibold">
          Enter a Contract
        </h2>
        <p className="mb-6 max-w-prose text-muted-foreground">
          One at a time, including the management agreement. Use Save and add another to enter the next straight away.
        </p>
        <EnterContractForm associationId={associationId} chapter={chapter} />
      </section>
    </main>
  );
}

function ContractTable({
  associationId,
  chapter,
  contracts,
  caption,
}: {
  associationId: string;
  chapter: GoverningChapter;
  contracts: WorkspaceContract[];
  caption: string;
}) {
  return (
    <table className="w-full border-collapse text-left">
      <caption className="sr-only">Contracts: {caption}</caption>
      <thead>
        <tr className="border-b-2 border-foreground/60">
          <th scope="col" className="py-2 pr-4">
            Party and subject
          </th>
          <th scope="col" className="py-2 pr-4">
            Dates
          </th>
          <th scope="col" className="py-2 pr-4">
            First-year value
          </th>
          <th scope="col" className="py-2">
            Document
          </th>
        </tr>
      </thead>
      <tbody>
        {contracts.map((contract) => (
          <tr key={contract.contractId} className="border-b border-border align-top">
            <th scope="row" className="py-3 pr-4 font-normal">
              <Link href={`/associations/${associationId}/contracts/${contract.contractId}`} prefetch={false} className="font-semibold">
                {contract.party}
              </Link>
              <span className="block">{contract.subject}</span>
              {contract.flaggedSections.map((section) => (
                <span key={section} className="mt-1 block w-fit rounded-md bg-notice px-2 py-1 text-notice-foreground">
                  Flagged: {sectionInfo(section, chapter).heading}
                </span>
              ))}
            </th>
            <td className="py-3 pr-4">
              {formatCalendarDate(contract.startsOn)} to{" "}
              {contract.endsOn ? formatCalendarDate(contract.endsOn) : "no fixed end date"}
            </td>
            <td className="py-3 pr-4">{contract.firstYearValueCents ? formatDollars(contract.firstYearValueCents) : "Not recorded"}</td>
            <td className="py-3">
              {contract.publication ? (
                "Published"
              ) : contract.documentNeeded ? (
                <span className="font-semibold text-problem">Not published: required, as it is flagged</span>
              ) : (
                "Not published"
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
