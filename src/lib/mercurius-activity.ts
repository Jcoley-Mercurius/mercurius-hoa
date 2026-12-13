import { governingChapterName, isGoverningChapter } from "@/server/associations/governing-chapter";
import type { AuditEntry } from "@/server/associations/queries";

/**
 * Mercurius activity as words (D-114): each Staff Console action touching an
 * Association, described for its Managers.
 */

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

/** A correction of the governing chapter (D-258), with its reason. */
export function describeChapterChange(detail: Detail): string {
  const name = (chapter: unknown) => (isGoverningChapter(chapter) ? governingChapterName(chapter) : `Chapter ${String(chapter)}`);
  const reason = String(detail.reason);
  return [
    `Corrected the governing chapter from ${name(detail.from)} to ${name(detail.to)}: ${/[.!?]$/.test(reason) ? reason : `${reason}.`}`,
    detail.timeshareCleared ? "“Contains timeshare units” is cleared, as it applies only to a condominium." : null,
  ]
    .filter(Boolean)
    .join(" ");
}

/** What a Mercurius Staff action did, in a few words, as the Workspace's Mercurius activity lists it (D-114). */
export function describeMercuriusActivity(entry: Pick<AuditEntry, "command" | "detail">): string {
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
    case "association.change_chapter":
      return describeChapterChange(detail);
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
    case "bid_request.open_bid_file":
      return `Opened ${String(detail.businessName)}'s Bid on ${String(detail.title)}, version ${String(detail.version)}`;
    case "referral_request.no_fit":
      return `Answered the Referral Request on ${String(detail.title)}: No Marketplace Vendor fits${detail.reason ? `. ${String(detail.reason)}` : ""}`;
    default:
      return "Changed the Association's setup";
  }
}
