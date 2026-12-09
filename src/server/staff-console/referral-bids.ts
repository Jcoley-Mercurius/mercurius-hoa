import { sql } from "kysely";

import { bidFields, BID_FILE_TYPES, markScopeLines, type BidForm } from "@/server/bid-requests/bids";
import { localDate } from "@/server/clock/calendar";
import { CommandRefused } from "@/server/commands/command";
import { optionalText, requiredText } from "@/server/commands/fields";
import { FileRefused, MAX_FILE_BYTES } from "@/server/files/file-store";
import { isPostgresError } from "./database";
import { openReferralRequestIn } from "./referral-requests";
import type { SignedInStaff, StaffServices } from "./services";

/**
 * Recording a Bid from a Referral (D-017, D-052, D-108, D-114).
 *
 * Mercurius Staff record a referred Candidate's Bid on the same D-052 form as the
 * Manager, checked by the same pure rules, while the Bid Request is Open and the
 * Referral Request not withdrawn. Each version records who entered it, so the
 * Manager sees which were staff's; two versions received the same day are
 * flagged as a possible duplicate, whoever entered them. In one transaction the
 * Staff Console:
 *
 * 1. opens the Referral Request, which logs the view as Mercurius activity and
 *    gives the Referral's Bid so far, the current Scope Lines and the
 *    Association's time zone;
 * 2. checks the form, then keeps the Bid's file after checking its type and size;
 * 3. records it through staff_console.record_bid, which holds the rules the
 *    database must (a Referral's Candidate, Open, the next version) and logs it as
 *    Mercurius activity.
 *
 * Staff record nothing after close: corrections then stay with the Manager (D-044).
 */

export const RECORD_REFERRAL_BID = "bid_request.record_bid";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function recordReferralBid(
  services: Pick<StaffServices, "database" | "clock" | "files">,
  staff: Pick<SignedInStaff, "id">,
  referralRequestId: string,
  candidateId: string,
  form: BidForm,
): Promise<{ bidVersionId: string; version: number }> {
  if (!UUID.test(referralRequestId)) throw new CommandRefused(RECORD_REFERRAL_BID, "There is no such Referral Request.");
  if (!UUID.test(candidateId)) throw new CommandRefused(RECORD_REFERRAL_BID, "There is no such Referral.");
  const now = services.clock.now();

  try {
    return await services.database.transaction(async (tx) => {
      const request = await openReferralRequestIn(tx, staff.id, now, referralRequestId);
      const referral = request.referralsMade.find((made) => made.candidateId === candidateId);
      if (!referral) throw new CommandRefused(RECORD_REFERRAL_BID, "There is no such Referral on this Referral Request.");
      if (request.withdrawal) {
        throw new CommandRefused(
          RECORD_REFERRAL_BID,
          "The Manager withdrew this Referral Request, so the Manager records its Bids now.",
        );
      }
      if (request.state !== "open") {
        throw new CommandRefused(
          RECORD_REFERRAL_BID,
          "Mercurius Staff record Bids only while the Bid Request is Open. The Manager records any correction.",
        );
      }

      const name = referral.businessName;
      const fields = bidFields(RECORD_REFERRAL_BID, form, localDate(now, request.timeZone));
      const marks = markScopeLines(RECORD_REFERRAL_BID, request.bidScopeLines, form.scopeLines);
      const previous = referral.bids.at(-1);
      const version = (previous?.version ?? 0) + 1;
      const reason = previous
        ? requiredText(RECORD_REFERRAL_BID, `The reason for version ${version} of ${name}'s Bid`, form.reason ?? "")
        : null;
      if (!optionalText(form.uploadId) && !previous) {
        throw new CommandRefused(RECORD_REFERRAL_BID, `Attach the original file of ${name}'s Bid.`);
      }
      const file = optionalText(form.uploadId)
        ? await keepBidFile(services, request.associationId, form.uploadId!, now, name)
        : null;

      const { rows } = await sql<{ bidVersionId: string }>`
        select staff_console.record_bid(
          ${staff.id}::uuid, ${now}, ${candidateId}::uuid, ${version}::integer,
          ${file ? JSON.stringify(file) : null}::jsonb,
          ${JSON.stringify({ ...fields, reason })}::jsonb,
          ${JSON.stringify(marks)}::jsonb
        ) as "bidVersionId"
      `.execute(tx);
      return { bidVersionId: rows[0]!.bidVersionId, version };
    });
  } catch (error) {
    if (isPostgresError(error, "23505")) {
      throw new CommandRefused(
        RECORD_REFERRAL_BID,
        "Someone has just recorded a version of this Bid. Reload the page and try again.",
      );
    }
    if (isPostgresError(error, "23514") || isPostgresError(error, "P0002")) {
      throw new CommandRefused(RECORD_REFERRAL_BID, (error as Error).message.replace(/\.?$/, "."));
    }
    throw error;
  }
}

/** Checks the uploaded Bid and moves it into records, for the function to record. */
async function keepBidFile(
  services: Pick<StaffServices, "files">,
  associationId: string,
  uploadId: string,
  now: Date,
  businessName: string,
) {
  try {
    const { id, storageKey, contentType, sizeBytes, sha256, fileName } = await services.files.keepUnrecorded({
      associationId,
      uploadId,
      types: BID_FILE_TYPES,
      maxBytes: MAX_FILE_BYTES,
      now,
    });
    return { id, storageKey, contentType, sizeBytes, sha256, fileName: fileName ?? null };
  } catch (error) {
    if (error instanceof FileRefused) throw new CommandRefused(RECORD_REFERRAL_BID, `${businessName}'s Bid: ${error.message}`);
    throw error;
  }
}
