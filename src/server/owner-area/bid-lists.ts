import { REFERRAL_FEE_LINE } from "@/lib/bid-requests";
import { localDate } from "@/server/clock/calendar";
import type { Database } from "@/server/db/database";
import type { PriceBasis } from "@/server/db/schema.generated";
import { bidSummaries, type BidSummary } from "@/server/bid-requests/bid-summary";
import { isShown } from "./visibility";

/**
 * The Bid Lists page of the Owner Area (D-013, D-046; § 720.303(4)(b)1.e): each
 * Bid Request's latest Published Bid List, with each Vendor, amount and date
 * received, for 12 months after the close of bidding it lists. A correction shows
 * as "Corrected <time>", with every earlier Published version. Never who
 * published or authorised it (D-010), nor a version that was never Published.
 *
 * A condominium's Bid List carries a Bid Summary of each Bid on it over $500
 * (D-261, D-278; § 718.111(12)(g)2.g), from its latest Published version, and
 * they leave with it. Never Vendor contact details or the Bid document (D-013).
 */

export interface OwnerBidListEntry {
  candidateId: string;
  businessName: string;
  /** Null only for a Bid of unit rates alone. */
  amountCents: number | null;
  priceBasis: PriceBasis;
  receivedOn: string;
  /** "Mercurius receives a Referral Fee from this Vendor if selected.", on a referred Vendor (D-030). */
  referralFee: string | null;
}

export interface OwnerBidListVersion {
  publishedAt: Date;
  /** The close of bidding whose Bids it lists. */
  closedOn: string;
  /** In the order listed: alphabetical by Vendor. */
  entries: OwnerBidListEntry[];
}

export interface OwnerBidList extends OwnerBidListVersion {
  bidRequestId: string;
  title: string;
  /** When its first version was Published. */
  firstPublishedAt: Date;
  /** Earlier Published versions, newest first; empty unless it was corrected. */
  previousVersions: OwnerBidListVersion[];
  /**
   * The Bid Summaries Published with the latest version, in the order listed;
   * null when it carried none, as a Chapter 720 Bid List never does.
   */
  bidSummaries: BidSummary[] | null;
}

/** The Bid Lists shown in the Owner Area today, most recently closed first. */
export async function ownerBidLists(database: Database, associationId: string, now: Date): Promise<OwnerBidList[]> {
  return database.inAssociation(associationId, async (tx) => {
    const { timeZone } = await tx
      .selectFrom("association")
      .select("timeZone")
      .where("id", "=", associationId)
      .executeTakeFirstOrThrow();
    const today = localDate(now, timeZone);

    const versions = await tx
      .selectFrom("bidListPublication")
      .innerJoin("bidListVersion", "bidListVersion.id", "bidListPublication.bidListVersionId")
      .innerJoin("bidRequest", "bidRequest.id", "bidListVersion.bidRequestId")
      .select([
        "bidListVersion.id",
        "bidListVersion.bidRequestId",
        "bidListVersion.closedOn",
        "bidRequest.title",
        "bidListPublication.publishedAt",
        "bidListPublication.bidSummaries",
      ])
      .where("bidListPublication.associationId", "=", associationId)
      .orderBy("bidListVersion.bidRequestId")
      .orderBy("bidListVersion.version", "desc")
      .execute();
    type Row = (typeof versions)[number];

    // Each Bid Request's Published versions, newest first; shown while its latest is.
    const byRequest = new Map<string, { latest: Row; previous: Row[] }>();
    for (const row of versions) {
      const group = byRequest.get(row.bidRequestId);
      if (group) group.previous.push(row);
      else byRequest.set(row.bidRequestId, { latest: row, previous: [] });
    }
    const shown = [...byRequest.values()].filter(({ latest }) => isShown({ kind: "bid_list", closedOn: latest.closedOn }, today));
    if (shown.length === 0) return [];

    const entries = await tx
      .selectFrom("bidListEntry")
      .innerJoin("bidVersion", "bidVersion.id", "bidListEntry.bidVersionId")
      .innerJoin("candidate", "candidate.id", "bidListEntry.candidateId")
      .select([
        "bidListEntry.bidListVersionId",
        "bidListEntry.candidateId",
        "bidListEntry.bidVersionId",
        "candidate.businessName",
        "candidate.source",
        "bidVersion.amountCents",
        "bidVersion.priceBasis",
        "bidVersion.receivedOn",
        "bidVersion.termMonths",
        "bidVersion.startOn",
      ])
      .where(
        "bidListEntry.bidListVersionId",
        "in",
        shown.flatMap(({ latest, previous }) => [latest, ...previous].map((row) => row.id)),
      )
      .orderBy("bidListEntry.position")
      .execute();
    const version = (row: Row): OwnerBidListVersion => ({
      publishedAt: row.publishedAt,
      closedOn: row.closedOn,
      entries: entries
        .filter((entry) => entry.bidListVersionId === row.id)
        .map((entry) => ({
          candidateId: entry.candidateId,
          businessName: entry.businessName,
          amountCents: entry.amountCents === null ? null : Number(entry.amountCents),
          priceBasis: entry.priceBasis,
          receivedOn: entry.receivedOn,
          referralFee: entry.source === "referral" ? REFERRAL_FEE_LINE : null,
        })),
    });

    // Each summarised Bid's marks on the Scope Lines, in order. Scope Lines lock at close.
    const summarised = shown.filter(({ latest }) => latest.bidSummaries).map(({ latest }) => latest.id);
    const summarisedBids = entries.filter((entry) => summarised.includes(entry.bidListVersionId));
    const marks =
      summarisedBids.length === 0
        ? []
        : await tx
            .selectFrom("bidScopeLineMark")
            .innerJoin("scopeLine", "scopeLine.id", "bidScopeLineMark.scopeLineId")
            .select(["bidScopeLineMark.bidVersionId", "bidScopeLineMark.mark", "scopeLine.description"])
            .where(
              "bidScopeLineMark.bidVersionId",
              "in",
              summarisedBids.map((entry) => entry.bidVersionId),
            )
            .where("scopeLine.position", "is not", null)
            .orderBy("scopeLine.position")
            .execute();
    const summariesOf = (row: Row): BidSummary[] | null =>
      row.bidSummaries
        ? bidSummaries(
            entries
              .filter((entry) => entry.bidListVersionId === row.id)
              .map((entry) => ({
                candidateId: entry.candidateId,
                businessName: entry.businessName,
                amountCents: entry.amountCents === null ? null : Number(entry.amountCents),
                priceBasis: entry.priceBasis,
                termMonths: entry.termMonths,
                startOn: entry.startOn,
                receivedOn: entry.receivedOn,
                marks: marks.filter((mark) => mark.bidVersionId === entry.bidVersionId),
              })),
          )
        : null;

    return shown
      .map(({ latest, previous }) => ({
        bidRequestId: latest.bidRequestId,
        title: latest.title,
        ...version(latest),
        firstPublishedAt: (previous.at(-1) ?? latest).publishedAt,
        previousVersions: previous.map(version),
        bidSummaries: summariesOf(latest),
      }))
      .sort((a, b) => b.closedOn.localeCompare(a.closedOn) || a.title.localeCompare(b.title));
  });
}
