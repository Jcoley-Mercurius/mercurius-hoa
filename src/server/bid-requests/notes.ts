import { randomUUID } from "node:crypto";

import { CommandRefused, defineCommand } from "@/server/commands/command";
import { optionalText } from "@/server/commands/fields";

/**
 * The Manager's notes on the Bid Comparison (D-022, D-053): one on each Bid and
 * one overall for the Bid Request. Each is labelled with the name of the Manager
 * who wrote it and always goes into the Board Packet. The app never polices what
 * a note says: neutrality binds the app, not the Manager.
 *
 * A note is its own insert-only record. Writing one never makes a new version of
 * the Vendor's Bid, and every earlier wording is kept; writing it empty clears it.
 * Notes can be written whatever state the Bid Request is in, since the comparison
 * and the Board Packet are produced both before and after bidding closes (D-045).
 */
export const writeComparisonNote = defineCommand<
  {
    associationId: string;
    bidRequestId: string;
    /** The Candidate whose Bid the note is on; left out for the overall note. */
    candidateId?: string | null;
    /** Empty clears the note. */
    note: string;
  },
  { noteId: string }
>({
  name: "bid_request.write_note",
  actors: ["manager"],
  associationId: (input) => input.associationId,
  async execute({ tx, now, actor, associationId }, input) {
    const request = await tx
      .selectFrom("bidRequest")
      .select("id")
      .where("id", "=", input.bidRequestId)
      .executeTakeFirst();
    if (!request) throw new CommandRefused(this.name, "There is no such Bid Request.");

    const candidateId = input.candidateId ?? null;
    let businessName: string | null = null;
    if (candidateId) {
      const candidate = await tx
        .selectFrom("candidate")
        .select(["businessName"])
        .where("id", "=", candidateId)
        .where("bidRequestId", "=", input.bidRequestId)
        .executeTakeFirst();
      if (!candidate) throw new CommandRefused(this.name, "That Candidate is not on this Bid Request.");
      businessName = candidate.businessName;
      const bid = await tx.selectFrom("bidVersion").select("id").where("candidateId", "=", candidateId).executeTakeFirst();
      if (!bid) {
        throw new CommandRefused(this.name, `There is no Bid from ${businessName} to note yet. Record its Bid first.`);
      }
    }

    const body = optionalText(input.note);
    let current = tx
      .selectFrom("bidComparisonNote")
      .select("body")
      .where("bidRequestId", "=", input.bidRequestId)
      .orderBy("writtenAt", "desc")
      .orderBy("sequence", "desc");
    current = candidateId ? current.where("candidateId", "=", candidateId) : current.where("candidateId", "is", null);
    const previous = (await current.executeTakeFirst())?.body ?? null;
    if (previous === body) throw new CommandRefused(this.name, body ? "Nothing would change." : "There is no note to clear.");

    const noteId = randomUUID();
    await tx
      .insertInto("bidComparisonNote")
      .values({
        id: noteId,
        associationId,
        bidRequestId: input.bidRequestId,
        candidateId,
        writtenAt: now,
        writtenById: actor.id,
        writtenByName: actor.name,
        body,
      })
      .execute();
    return {
      output: { noteId },
      audit: {
        bidRequestId: input.bidRequestId,
        noteId,
        on: candidateId ? { candidateId, businessName } : "overall",
        from: previous,
        to: body,
      },
    };
  },
});
