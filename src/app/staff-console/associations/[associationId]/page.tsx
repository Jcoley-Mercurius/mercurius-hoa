import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { formatInstant } from "@/lib/format";
import { governingChapterName } from "@/server/associations/governing-chapter";
import { formatDollars } from "@/lib/money";
import { feeAmountCents, FEE_STATUS_LABELS } from "@/server/referrals/fee";
import { referralFeesOf } from "@/server/staff-console/referral-fees";
import { hoaDomain, siteOrigin } from "@/server/env";
import type { DnsRecord } from "@/server/domains/hosting";
import {
  consoleResendRefusal,
  getAssociationSetup,
  setupName,
  type SetupOwnDomain,
} from "@/server/staff-console/associations";
import { staffServices } from "@/server/staff-console/runtime";
import type { AddressDone, OtherFormNote } from "../../actions";
import { INVITATION_STATUS_NAMES, setupStatusName, STAFF_TIME_ZONE } from "../../describe";
import {
  ChangeFirmForm,
  ChangeChapterForm,
  ChangeSubdomainForm,
  CheckDomainForm,
  ConnectDomainForm,
  RecordDepartureForm,
  ReleaseDomainForm,
  ResendInvitationForm,
  ResetDemoForm,
  ResetManagerFactorForm,
} from "../../forms";
import { PageFrame } from "../../page-frame";
import { requireStaff } from "../../session";

export const metadata: Metadata = { title: "Association setup" };

// A demo's reset runs the Heron Reach seed inside the form's action (D-157).
export const maxDuration = 300;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Props = {
  params: Promise<{ associationId: string }>;
  searchParams: Promise<{ created?: string; done?: string; otherForm?: string }>;
};

/** What the page says after an address action (D-065, D-073). */
const DONE: Record<AddressDone, string> = {
  "firm-changed":
    "Recorded. The outgoing Managers are removed and the incoming Manager has been sent an invitation.",
  subdomain: "The subdomain is changed. The old address redirects to the new one.",
  connected: "The domain is connected. Give the Association the DNS records below, then check them.",
  configured: "The domain works. The Mercurius address now redirects to it.",
  "still-configured": "The domain still works. The Mercurius address keeps redirecting to it.",
  "stopped-working":
    "The domain has stopped working: the check found its DNS records no longer set. The Mercurius address no longer redirects to it, and serves the Public Site and Owner Area again until a check finds the records below.",
  "not-configured":
    "The DNS records aren't set yet. Check again once the Association has set them; a DNS change can take a few hours to show.",
  released: "The domain is released. The Mercurius address serves the Public Site and Owner Area again.",
  left: "Recorded. The Public Site and Owner Area are offline, its own domain is released and its records are read-only.",
  reset:
    "The demo is reset. This is the fresh copy, at the same address and with the same Managers; the old copy is archived.",
  "invitation-resent":
    "A new link has been sent, and the old one no longer works. It is logged as Mercurius activity.",
  "chapter-changed":
    "The governing chapter is corrected, and logged as Mercurius activity. Every published document stays published; the Managers are asked to re-file any document in a section the new chapter doesn't have.",
  "left-domain-on-hosting":
    "Recorded. The Public Site and Owner Area are offline and its records are read-only. Vercel couldn't remove its own domain just now: it serves nothing, but remove it from the Vercel project by hand, with its www. or bare form if that was added.",
};

/** What the page adds after an address action about the own domain's other form (D-240). */
function otherFormNote(note: string | undefined, ownDomain: SetupOwnDomain | null): string | null {
  const other = ownDomain?.otherForm;
  if (!other) return null;
  switch (note as OtherFormNote) {
    case "refused":
      return other.added ? null : `${other.domain} wasn't added, so it doesn't redirect to ${ownDomain.domain}: see why below.`;
    case "working":
      return `${other.domain} redirects to ${ownDomain.domain}.`;
    case "not-working":
      return `${other.domain} doesn't redirect to ${ownDomain.domain} yet: its DNS records below aren't set. That doesn't change where the Mercurius address goes.`;
    default:
      return null;
  }
}

/** The DNS records hosting asked for, for one name. */
function DnsRecordsTable({ caption, records }: { caption: string; records: DnsRecord[] }) {
  return (
    <table className="mb-6 w-full max-w-3xl border-collapse text-left">
      <caption className="mb-2 text-left font-semibold">{caption}</caption>
      <thead>
        <tr className="border-b-2 border-foreground/60">
          <th scope="col" className="py-2 pr-4">Type</th>
          <th scope="col" className="py-2 pr-4">Name</th>
          <th scope="col" className="py-2">Value</th>
        </tr>
      </thead>
      <tbody>
        {records.map((record) => (
          <tr key={`${record.type} ${record.name} ${record.value}`} className="border-b border-border align-top">
            <td className="py-3 pr-4">{record.type}</td>
            <td className="py-3 pr-4 font-mono break-all">{record.name}</td>
            <td className="py-3 font-mono break-all">{record.value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Whether the own domain works, in a few words (D-239). */
function ownDomainStatus(ownDomain: SetupOwnDomain): string {
  if (ownDomain.configured) return "working; the Mercurius address redirects to it";
  if (ownDomain.stoppedWorkingAt) {
    return `stopped working on ${formatInstant(ownDomain.stoppedWorkingAt, STAFF_TIME_ZONE)}; the Mercurius address serves the Public Site and Owner Area again`;
  }
  return "waiting for its DNS records";
}

/** One Association's setup facts, Managers and Manager invitations (D-063). */
export default async function AssociationSetupPage({ params, searchParams }: Props) {
  const staff = await requireStaff();
  const { associationId } = await params;
  const { created, done, otherForm: otherFormDone } = await searchParams;
  if (!UUID.test(associationId)) notFound();
  const services = staffServices();
  const association = await getAssociationSetup(services.database, associationId, services.clock.now());
  if (!association) notFound();
  const waiting = association.invitations.filter((invitation) => invitation.status !== "accepted");
  const { firm } = association;
  const { ownDomain, departure, archive } = association;
  // Neither a departed Association nor an archived demo can be changed.
  const readOnly = departure !== null || archive !== null;
  // Invitations staff may send a new link for (D-238).
  const resendable = new Set(
    readOnly
      ? []
      : waiting
          .filter((invitation) => consoleResendRefusal(invitation, association.managers) === null)
          .map((invitation) => invitation.id),
  );
  const doneMessage =
    done && Object.hasOwn(DONE, done)
      ? [DONE[done as AddressDone], otherFormNote(otherFormDone, ownDomain)].filter(Boolean).join(" ")
      : null;
  const address = new URL(siteOrigin(association.subdomain)).host;
  const fees = await referralFeesOf(services, association.id);

  return (
    <PageFrame title={setupName(association)} staff={staff}>
      {created && (
        <p role="status" className="mb-8 rounded-md border-2 border-primary p-4">
          The Association is set up, and its first Manager has been sent an invitation.
        </p>
      )}
      {doneMessage && (
        <p role="status" className="mb-8 rounded-md border-2 border-primary p-4">
          {doneMessage}
        </p>
      )}

      {archive && (
        <p role="status" className="mb-8 rounded-md border-2 border-foreground p-4">
          <strong>
            An archived demo, since {formatInstant(archive.archivedAt, STAFF_TIME_ZONE)}.
          </strong>{" "}
          {archive.replacedBy ? (
            <>
              {archive.by.name}
              {archive.by.kind === "manager" ? ", a Manager of the demo," : ""} reset it, and{" "}
              <Link href={`/associations/${archive.replacedBy}`} prefetch={false}>
                the fresh copy
              </Link>{" "}
              took over {new URL(siteOrigin(archive.fromSubdomain)).host} and its Managers.
            </>
          ) : (
            <>A reset or new demo that didn&apos;t finish; it was at {new URL(siteOrigin(archive.fromSubdomain)).host}.</>
          )}{" "}
          It is kept read-only, serves nothing at any address and is listed only here.
        </p>
      )}

      <section aria-labelledby="facts-heading">
        <h2 id="facts-heading" className="mb-4 text-2xl font-semibold">
          Setup
        </h2>
        <dl className="grid max-w-3xl grid-cols-[minmax(10rem,auto)_1fr] gap-x-6 gap-y-3">
          <dt className="font-semibold">Legal name</dt>
          <dd>{association.legalName}</dd>
          <dt className="font-semibold">Display name</dt>
          <dd>{association.displayName ?? "Not set by a Manager yet"}</dd>
          <dt className="font-semibold">County</dt>
          <dd>{association.county}</dd>
          <dt className="font-semibold">Governing chapter</dt>
          <dd>{governingChapterName(association.governingChapter)}</dd>
          <dt className="font-semibold">Demo</dt>
          <dd>{association.demo ? "Yes: a demonstration, not a real association" : "No"}</dd>
          <dt className="font-semibold">Status</dt>
          <dd>{setupStatusName(association)}</dd>
          <dt className="font-semibold">Set up</dt>
          <dd>{formatInstant(association.createdAt, STAFF_TIME_ZONE)}</dd>
        </dl>

        {!readOnly && (
          <>
            <h3 className="mt-8 mb-3 text-xl font-semibold">Correct the governing chapter</h3>
            <p className="mb-4 max-w-prose">
              Only when the chapter was set wrongly, such as a condominium set up as Chapter 720. Nothing is unpublished
              or deleted. Every deadline, Reminder, retention date, the website-voluntary note, the competitive-bid figure
              and the wording follow the new chapter at once, and the Managers are asked to re-file any document in a
              section the new chapter&apos;s catalog doesn&apos;t have. Correcting a condominium to Chapter 720 clears
              &ldquo;Contains timeshare units&rdquo;.
            </p>
            <ChangeChapterForm associationId={association.id} current={association.governingChapter} />
          </>
        )}
      </section>

      <section aria-labelledby="managers-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="managers-heading" className="mb-4 text-2xl font-semibold">
          Managers
        </h2>
        {association.managers.length === 0 ? (
          <p>No Manager has accepted an invitation yet.</p>
        ) : (
          <>
            <p className="mb-6 max-w-prose">
              If a Manager loses their authenticator app, phone the Management Firm&apos;s contact on file to confirm
              it first:{" "}
              {firm.phone ? (
                <strong>
                  {firm.name ?? "the firm"}, {firm.phone}
                </strong>
              ) : (
                "no telephone is on file, so find the firm's number from its own records, never from the request"
              )}
              . Resetting removes their authenticator and backup codes and signs them out; they set up a new one at
              their next sign-in.
            </p>
            <ul className="space-y-6">
              {association.managers.map((manager) => (
                <li key={manager.personId} className="border-l-4 border-border pl-4">
                  <p>
                    <span className="font-semibold">{manager.name}</span>, {manager.email}
                  </p>
                  <p className="mt-1 text-muted-foreground">
                    {manager.twoFactorEnabled
                      ? "Authenticator app set up"
                      : "Sets up an authenticator app at next sign-in"}
                  </p>
                  {manager.twoFactorEnabled && !readOnly && (
                    <div className="mt-3">
                      <ResetManagerFactorForm
                        associationId={association.id}
                        personId={manager.personId}
                        name={manager.name}
                      />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}

        {waiting.length > 0 && (
          <>
            <h3 className="mt-8 mb-3 text-xl font-semibold">Invitations</h3>
            {resendable.size > 0 && (
              <p className="mb-4 max-w-prose">
                No Manager can sign in yet, so you can send a new link for the newest invitation to each address. The
                old link stops working. Once a Manager can sign in, resending is theirs to do from the Workspace.
              </p>
            )}
            <table className="w-full max-w-3xl border-collapse text-left">
              <caption className="sr-only">Manager invitations not yet accepted, newest first</caption>
              <thead>
                <tr className="border-b-2 border-foreground/60">
                  <th scope="col" className="py-2 pr-4">E-mail address</th>
                  <th scope="col" className="py-2 pr-4">Sent</th>
                  <th scope="col" className="py-2 pr-4">Status</th>
                  <th scope="col" className="py-2">
                    <span className="sr-only">Action</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {waiting.map((invitation) => (
                  <tr key={invitation.id} className="border-b border-border align-top">
                    <th scope="row" className="py-3 pr-4 font-normal break-all">
                      {invitation.email}
                    </th>
                    <td className="py-3 pr-4">{formatInstant(invitation.invitedAt, STAFF_TIME_ZONE)}</td>
                    <td className="py-3 pr-4">{INVITATION_STATUS_NAMES[invitation.status]}</td>
                    <td className="py-3">
                      {resendable.has(invitation.id) && (
                        <ResendInvitationForm associationId={association.id} invitationId={invitation.id} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>

      <section aria-labelledby="firm-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="firm-heading" className="mb-4 text-2xl font-semibold">
          Management Firm
        </h2>
        <p className="mb-6 max-w-prose">On file: {firm.name ?? "not set by a Manager yet"}.</p>
        {association.firmChanges.length > 0 && (
          <>
            <h3 className="mb-3 text-xl font-semibold">Changes of Management Firm</h3>
            <ul className="mb-8 space-y-3">
              {association.firmChanges.map((change) => (
                <li key={change.id} className="border-l-4 border-border pl-4">
                  <p>
                    {formatInstant(change.changedAt, STAFF_TIME_ZONE)}: from {change.outgoingFirmName ?? "no firm on file"}{" "}
                    to {change.incomingFirmName}, on {change.authorisingDirector}&apos;s written instruction
                    {change.instructionFileName ? ` (${change.instructionFileName})` : ""}.
                  </p>
                  <p className="text-muted-foreground">Incoming Manager invited: {change.incomingManagerEmail}</p>
                </li>
              ))}
            </ul>
          </>
        )}
        {!readOnly && (
          <>
            <h3 className="mb-3 text-xl font-semibold">Record a change of Management Firm</h3>
            <p className="mb-6 max-w-prose">
              Only on a director&apos;s written instruction. Every current Manager is removed, invitations they sent
              are withdrawn, the firm on file is replaced and the incoming Manager is invited.
            </p>
            <ChangeFirmForm associationId={association.id} />
          </>
        )}
      </section>

      <section aria-labelledby="addresses-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="addresses-heading" className="mb-4 text-2xl font-semibold">
          Addresses
        </h2>
        <dl className="grid max-w-3xl grid-cols-[minmax(10rem,auto)_1fr] gap-x-6 gap-y-3">
          <dt className="font-semibold">Mercurius address</dt>
          <dd className="break-all">{archive ? "None: an archived demo serves nothing" : address}</dd>
          <dt className="font-semibold">Former addresses</dt>
          <dd>
            {association.formerSubdomains.length === 0 ? (
              "None"
            ) : (
              <ul>
                {association.formerSubdomains.map((former) => (
                  <li key={former.subdomain} className="break-all">
                    {new URL(siteOrigin(former.subdomain)).host}, until{" "}
                    {formatInstant(former.retiredAt, STAFF_TIME_ZONE)}
                  </li>
                ))}
              </ul>
            )}
          </dd>
          <dt className="font-semibold">Own domain</dt>
          <dd className="break-all">
            {ownDomain ? `${ownDomain.domain}: ${ownDomainStatus(ownDomain)}` : "None"}
          </dd>
        </dl>

        {!readOnly && (
          <>
            <h3 className="mt-8 mb-3 text-xl font-semibold">Change the subdomain</h3>
            <ChangeSubdomainForm associationId={association.id} hoaDomain={hoaDomain()} />

            <h3 className="mt-8 mb-3 text-xl font-semibold">Own domain</h3>
            {!ownDomain ? (
              <ConnectDomainForm associationId={association.id} />
            ) : (
              <>
                <p className="mb-4 max-w-prose">
                  {ownDomain.configured
                    ? `${ownDomain.domain} serves the Public Site and Owner Area, and the Mercurius address redirects to it. Check the DNS records at any time to confirm it still works.`
                    : ownDomain.stoppedWorkingAt
                      ? `${ownDomain.domain} stopped working: a check on ${formatInstant(ownDomain.stoppedWorkingAt, STAFF_TIME_ZONE)} found its DNS records no longer set. Until a check finds these records again, the Mercurius address serves the Public Site and Owner Area instead of redirecting to it.`
                      : `${ownDomain.domain} serves the Public Site and Owner Area once these records are set. The Mercurius address redirects to it once a check finds them.`}
                </p>
                <DnsRecordsTable
                  caption={`DNS records for ${ownDomain.domain}, connected ${formatInstant(ownDomain.connectedAt, STAFF_TIME_ZONE)}`}
                  // Once it works, the verification record has done its job.
                  records={ownDomain.dnsRecords.filter((record) => !(ownDomain.configured && record.type === "TXT"))}
                />
                {ownDomain.otherForm?.added && (
                  <DnsRecordsTable
                    caption={`DNS records for ${ownDomain.otherForm.domain}, which redirects to ${ownDomain.domain}`}
                    records={ownDomain.otherForm.dnsRecords}
                  />
                )}
                {ownDomain.otherForm && !ownDomain.otherForm.added && (
                  <p className="mb-6 max-w-prose">
                    {ownDomain.otherForm.domain} wasn&apos;t added, so it doesn&apos;t redirect to {ownDomain.domain}.{" "}
                    {ownDomain.otherForm.refusal} To add it once that is put right, release the domain and connect it
                    again.
                  </p>
                )}
                <CheckDomainForm associationId={association.id} />
                <h4 className="mt-8 mb-3 text-lg font-semibold">Release the domain</h4>
                <ReleaseDomainForm
                  associationId={association.id}
                  domain={ownDomain.domain}
                  otherForm={ownDomain.otherForm?.added ? ownDomain.otherForm.domain : null}
                />
              </>
            )}
          </>
        )}
      </section>

      <section aria-labelledby="fees-heading" className="mt-12 border-t border-border pt-8">
        <h2 id="fees-heading" className="mb-4 text-2xl font-semibold">
          Referral Fees
        </h2>
        {fees.length === 0 ? (
          <p>No Referral Fees from this Association.</p>
        ) : (
          <>
            {association.demo && (
              <p className="mb-4 max-w-prose">
                Demo entries: they show only here, and are left out of the ledger&apos;s totals and export.
              </p>
            )}
            <ul className="max-w-3xl list-disc pl-6">
              {fees.map((fee) => (
                <li key={fee.id} className="mb-2">
                  <Link href={`/referral-fees/${fee.id}`} prefetch={false}>
                    {fee.businessName}
                  </Link>
                  , {fee.bidRequestTitle}: {formatDollars(feeAmountCents(fee))}, {FEE_STATUS_LABELS[fee.status]}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      {association.demo && (
        <section aria-labelledby="demo-heading" className="mt-12 border-t border-border pt-8">
          <h2 id="demo-heading" className="mb-4 text-2xl font-semibold">
            Demo
          </h2>
          {association.replaces && (
            <p className="mb-4 max-w-prose">
              A reset made this copy from the Heron Reach seed.{" "}
              <Link href={`/associations/${association.replaces}`} prefetch={false}>
                The copy it replaced
              </Link>{" "}
              is archived.
            </p>
          )}
          {readOnly ? (
            <p className="max-w-prose">{archive ? "An archived demo can't be reset." : "It has left, so it can't be reset."}</p>
          ) : (
            <>
              <p className="mb-6 max-w-prose">
                Resetting makes a fresh copy of the Heron Reach demonstration, dated from today, and moves {address}{" "}
                and every Manager who can sign in to it. This copy is archived read-only and listed only here. Manager
                invitations not yet accepted stay behind: invite them again on the fresh copy. Any Manager of the demo
                can reset it from the Workspace too.
              </p>
              <ResetDemoForm associationId={association.id} address={address} />
            </>
          )}
        </section>
      )}

      {!archive && (
        <section aria-labelledby="leaving-heading" className="mt-12 border-t border-border pt-8">
          <h2 id="leaving-heading" className="mb-4 text-2xl font-semibold">
            Leaving Mercurius HOA
          </h2>
          {departure ? (
            <p className="max-w-prose">
              Left on {formatInstant(departure.leftAt, STAFF_TIME_ZONE)}, on {departure.authorisingDirector}&apos;s
              written instruction: {departure.writtenInstruction}. Its Public Site and Owner Area are offline, its own
              domain is released and its records are read-only.
            </p>
          ) : (
            <>
              <p className="mb-6 max-w-prose">
                Only on a director&apos;s written instruction. Its Public Site and Owner Area go offline, its own domain is
                released and its records become read-only. Nothing is deleted.
              </p>
              <RecordDepartureForm associationId={association.id} />
            </>
          )}
        </section>
      )}
    </PageFrame>
  );
}
