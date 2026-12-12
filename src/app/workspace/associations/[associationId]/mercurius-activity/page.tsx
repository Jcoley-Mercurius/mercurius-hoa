import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { formatInstant } from "@/lib/format";
import { getAssociationRecord, listMercuriusActivity, type AuditEntry } from "@/server/associations/queries";
import { peopleServices } from "@/server/people/runtime";
import { requireManagerOf } from "../../../session";

type Props = { params: Promise<{ associationId: string }> };

export const metadata: Metadata = { title: "Mercurius activity" };

type Detail = Record<string, unknown>;

/** What a check of the own domain found of the domain itself (D-239). */
function describeCheck(detail: Detail): string {
  // Checks logged before D-239 carry no change, and a passing one always read as the first.
  if (detail.change === "unconfigured") {
    return `Checked ${String(detail.domain)}: it has stopped working, so the Mercurius address no longer redirects to it and serves the Public Site and Owner Area again`;
  }
  if (detail.configured && (detail.change === "configured" || !("change" in detail))) {
    return `Checked ${String(detail.domain)}: it works, and the Mercurius address now redirects to it`;
  }
  return detail.configured
    ? `Checked ${String(detail.domain)}: it still works, and the Mercurius address still redirects to it`
    : `Checked ${String(detail.domain)}: its DNS records aren't set`;
}

/** The own domain leaving released, with its other form (D-240), as a clause. */
function released(detail: Detail): string {
  if (!detail.releasedDomain) return "";
  if (!detail.releasedOtherForm) return `, ${String(detail.releasedDomain)} is released`;
  return `, ${String(detail.releasedDomain)} and ${String(detail.releasedOtherForm)} are released`;
}

/** What a Mercurius Staff action did, in a few words. */
function describe(entry: AuditEntry): string {
  const detail = (entry.detail ?? {}) as Detail;
  switch (entry.command) {
    case "association.create":
      return "Set up the Association";
    case "manager.invite":
      return `Invited ${String(detail.email)} to be a Manager`;
    case "manager.resend_invitation":
      return `Sent ${String(detail.email)} a new Manager invitation`;
    case "demo.add_fictional_manager":
      return `Added ${String(detail.name)} as the demonstration's fictional Manager`;
    case "association.change_subdomain":
      return `Changed the Association's Mercurius subdomain from ${String(detail.from)} to ${String(detail.to)}; the old address redirects`;
    case "domain.connect": {
      const connected = detail.configured
        ? `Connected the Association's own domain, ${String(detail.domain)}`
        : `Connected the Association's own domain, ${String(detail.domain)}, waiting for its DNS records`;
      // Its other form, when it has one (D-240).
      if (!detail.otherForm) return connected;
      return detail.otherFormRefusal
        ? `${connected}. ${String(detail.otherForm)} wasn't added: ${String(detail.otherFormRefusal)}`
        : `${connected}, with ${String(detail.otherForm)} redirecting to it`;
    }
    case "domain.check":
      return `${describeCheck(detail)}${
        !detail.otherForm
          ? ""
          : detail.otherFormConfigured
            ? `. ${String(detail.otherForm)} redirects to it`
            : `. ${String(detail.otherForm)} doesn't redirect to it: its DNS records aren't set`
      }`;
    case "domain.release":
      return detail.otherForm
        ? `Released the Association's own domain, ${String(detail.domain)}, and ${String(detail.otherForm)}, which redirected to it`
        : `Released the Association's own domain, ${String(detail.domain)}`;
    case "association.change_firm": {
      const from = (detail.from ?? {}) as Detail;
      const to = (detail.to ?? {}) as Detail;
      const removed = ((detail.removedManagers ?? []) as Detail[]).map((manager) => String(manager.name));
      return [
        `Recorded a change of Management Firm${from.name ? ` from ${String(from.name)}` : ""} to ${String(to.name)}, on ${String(detail.authorisingDirector)}'s written instruction.`,
        removed.length > 0 ? `Removed ${removed.join(", ")} as Managers.` : null,
        `Invited ${String(detail.email)} to be a Manager.`,
      ]
        .filter(Boolean)
        .join(" ");
    }
    case "manager.reset_second_factor":
      return `Reset ${String(detail.name)}'s second factor after a phone check with the Management Firm: ${String(detail.phoneCheck)}`;
    case "association.leave":
      return `Recorded that the Association has left Mercurius HOA, on ${String(detail.authorisingDirector)}'s written instruction: the Public Site and Owner Area are offline${released(detail)} and the records are read-only`;
    case "association.reset_demo":
      return "Reset the demo: this fresh copy of the seed took over its address and its Managers";
    case "referral_request.view":
      return `Viewed the Referral Request on ${String(detail.title)}`;
    case "referral_request.open_document":
      return `Opened ${String(detail.documentTitle)}, shared on the Referral Request on ${String(detail.title)}`;
    case "referral.make":
      return `Referred ${String(detail.businessName)} (Marketplace ID ${String(detail.marketplaceId)}) to ${String(detail.title)}, introducing it by e-mail to ${String(detail.introducedTo)} with ${String(detail.managerCopied)} copied`;
    case "bid_request.record_bid":
      return Number(detail.version) > 1
        ? `Recorded version ${String(detail.version)} of ${String(detail.businessName)}'s Bid on ${String(detail.title)}: ${String(detail.reason)}`
        : `Recorded ${String(detail.businessName)}'s Bid on ${String(detail.title)}`;
    case "referral_request.no_fit":
      return `Answered the Referral Request on ${String(detail.title)}: No Marketplace Vendor fits${detail.reason ? `. ${String(detail.reason)}` : ""}`;
    default:
      return "Changed the Association's setup";
  }
}

/**
 * Every Staff Console action touching this Association (D-114), so the Manager
 * can see what Mercurius did. Mercurius Staff see only setup facts and what a
 * Referral needs (ADR-0001); everything they change is listed here.
 */
export default async function MercuriusActivityPage({ params }: Props) {
  const { associationId } = await params;
  await requireManagerOf(associationId);
  const { database } = peopleServices();
  const record = await getAssociationRecord(database, associationId);
  if (!record) notFound();
  const entries = await listMercuriusActivity(database, associationId);

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <h1 className="text-3xl font-semibold">Mercurius activity</h1>
      <p className="mt-4 mb-8 max-w-prose">
        Everything Mercurius Staff have done for this Association, newest first. Mercurius Staff see only its setup
        facts (names, county, Managers, address, demo flag, whether the site is live and the Management Firm&apos;s
        name and telephone), never its budget, Roster, Owner Area or Bids beyond those of the Vendors they referred.
      </p>
      {entries.length === 0 ? (
        <p>Mercurius Staff haven&apos;t done anything for this Association yet.</p>
      ) : (
        <ol className="space-y-3">
          {entries.map((entry, i) => (
            <li key={i} className="border-l-4 border-border pl-4">
              <p className="font-semibold">{describe(entry)}</p>
              {entry.command === "association.change_firm" && (
                <p>
                  <a href={`/associations/${associationId}/files/${String((entry.detail as Detail).instructionFileId)}`}>
                    Open the written instruction
                    {(entry.detail as Detail).instructionFileName
                      ? ` (${String((entry.detail as Detail).instructionFileName)})`
                      : ""}
                  </a>
                </p>
              )}
              <p className="text-muted-foreground">
                {entry.actor.name}, Mercurius Staff, {formatInstant(entry.occurredAt, record.timeZone)}
              </p>
            </li>
          ))}
        </ol>
      )}
    </main>
  );
}
