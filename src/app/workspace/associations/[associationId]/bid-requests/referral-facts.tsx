import { approvedLine, REFERRAL_FEE_LINE } from "@/lib/bid-requests";
import type { CandidateView } from "@/server/bid-requests/queries";

/**
 * What the Manager sees of a referred Candidate (D-030, D-104, D-105): that it
 * was approved and active on Mercurius Marketplace on the day it was checked,
 * never licensed, insured or vetted; what the Referral copied from Marketplace;
 * and that Mercurius receives a Referral Fee if it is selected.
 */
export function ReferralFacts({ referral }: { referral: NonNullable<CandidateView["referral"]> }) {
  return (
    <div className="mt-1">
      <p>{approvedLine(referral.approvedOn)}</p>
      <p className="text-muted-foreground">
        {[referral.services, referral.website, `Marketplace ID ${referral.marketplaceId}`].filter(Boolean).join(" · ")}
      </p>
      <p className="mt-1">{REFERRAL_FEE_LINE}</p>
    </div>
  );
}
