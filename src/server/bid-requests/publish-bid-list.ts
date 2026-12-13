import { siteStatus } from "@/server/associations/site-status";
import { CommandRefused, defineCommand } from "@/server/commands/command";
import { requiredText } from "@/server/commands/fields";
import { needsBidSummary } from "./bid-summary";
import { bidRequestOf } from "./commands";

/**
 * Publishing the Bid List to the Owner Area (D-010, D-013, D-046, D-088).
 *
 * - The Manager Publishes the latest prepared version, never an earlier one, and
 *   types the authorising director. Who published, when, and the director are
 *   recorded and never shown to owners.
 * - A Bid corrected after close prepares a new version, which waits to be
 *   Published like the first. Owners see the latest Published version, marked
 *   corrected, with every earlier Published one.
 * - While bidding is reopened, the latest version lists the Bids of a close that
 *   no longer stands, so it waits for bidding to close again.
 * - A Bid List is a generated posting: no (5)(g) confirmation (D-088).
 * - For a condominium, a Bid Summary of each Bid on it over $500 is Published
 *   with it, in the same step (D-261, D-278). The publication records that it
 *   carried them; a Chapter 720 Bid List never does.
 * - As with every Publish, nothing is Published while the site isn't live (D-075).
 */

export const publishBidList = defineCommand<
  { associationId: string; bidRequestId: string; bidListVersionId: string; authorisingDirector: string },
  { version: number }
>({
  name: "bid_request.publish_bid_list",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, actor, associationId }, input) {
    const request = await bidRequestOf(tx, this.name, input.bidRequestId);

    const status = await siteStatus(tx, associationId);
    if (status === "not_launched") {
      throw new CommandRefused(this.name, "The Public Site hasn't launched yet, so nothing can be published.");
    }
    if (status === "offline") {
      throw new CommandRefused(this.name, "The Public Site is offline, so nothing can be published.");
    }

    const versions = await tx
      .selectFrom("bidListVersion")
      .leftJoin("bidListPublication", "bidListPublication.bidListVersionId", "bidListVersion.id")
      .select(["bidListVersion.id", "bidListVersion.version", "bidListVersion.closedOn", "bidListPublication.publishedAt"])
      .where("bidListVersion.bidRequestId", "=", input.bidRequestId)
      .orderBy("bidListVersion.version", "desc")
      .execute();
    const [latest] = versions;
    const chosen = versions.find((version) => version.id === input.bidListVersionId);
    if (!latest || !chosen) throw new CommandRefused(this.name, "There is no such Bid List.");
    if (chosen.publishedAt) {
      throw new CommandRefused(this.name, `Version ${chosen.version} of this Bid List is already published.`);
    }
    if (chosen !== latest) {
      throw new CommandRefused(
        this.name,
        `Version ${latest.version} of this Bid List has been prepared since. Publish that version instead.`,
      );
    }
    if (request.state === "open") {
      throw new CommandRefused(
        this.name,
        "Bidding was reopened. Close it again to prepare the Bid List to publish.",
      );
    }

    // A list with nothing on it is published only to correct one owners already see.
    const vendors = await tx
      .selectFrom("bidListEntry")
      .innerJoin("candidate", "candidate.id", "bidListEntry.candidateId")
      .innerJoin("bidVersion", "bidVersion.id", "bidListEntry.bidVersionId")
      .select(["candidate.businessName", "bidVersion.amountCents", "bidVersion.priceBasis"])
      .where("bidListEntry.bidListVersionId", "=", latest.id)
      .orderBy("bidListEntry.position")
      .execute();
    const correcting = versions.some((version) => version.publishedAt !== null);
    if (vendors.length === 0 && !correcting) {
      throw new CommandRefused(this.name, "No Bids are listed, so there is nothing to publish.");
    }

    const authorisingDirector = requiredText(this.name, "The authorising director", input.authorisingDirector);

    const { governingChapter } = await tx
      .selectFrom("association")
      .select("governingChapter")
      .where("id", "=", associationId)
      .executeTakeFirstOrThrow();
    const withBidSummaries = governingChapter === "718";

    await tx
      .insertInto("bidListPublication")
      .values({
        bidListVersionId: latest.id,
        associationId,
        bidRequestId: input.bidRequestId,
        publishedAt: now,
        publisherId: actor.id,
        publisherName: actor.name,
        authorisingDirector,
        bidSummaries: withBidSummaries,
      })
      .execute();

    return {
      output: { version: latest.version },
      audit: {
        bidRequestId: input.bidRequestId,
        version: latest.version,
        closedOn: latest.closedOn,
        authorisingDirector,
        correction: correcting,
        vendors: vendors.map((vendor) => vendor.businessName),
        ...(withBidSummaries && {
          bidSummaries: vendors
            .filter((vendor) =>
              needsBidSummary({
                amountCents: vendor.amountCents === null ? null : Number(vendor.amountCents),
                priceBasis: vendor.priceBasis,
              }),
            )
            .map((vendor) => vendor.businessName),
        }),
      },
    };
  },
});
