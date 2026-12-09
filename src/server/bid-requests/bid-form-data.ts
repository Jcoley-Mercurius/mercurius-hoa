import { parseDollars } from "@/lib/money";
import type {
  BidChannel,
  BidStatement,
  GeneralLiabilityCover,
  PriceBasis,
  ScopeLineMark,
  WorkersCompCover,
} from "@/server/db/schema.generated";
import type { BidForm } from "./bids";

/**
 * The D-052 form as a browser sends it, read into a BidForm, whether the
 * Workspace or the Staff Console sent it (D-052, D-108). Each Scope Line's mark
 * and note arrive as mark:<id> and note:<id>, and the file as the upload the
 * browser made, under uploadField. Only what can't be read at all is a problem
 * here: the command checks the rest.
 */
export function readBidForm(form: FormData, uploadField: string): { bid: BidForm } | { problem: string } {
  const text = (name: string) => String(form.get(name) ?? "");

  const amount = text("amount").trim();
  const amountCents = amount === "" ? null : parseDollars(amount);
  if (amount !== "" && amountCents === null) return { problem: "Enter the amount in dollars, such as 58,800." };
  const term = text("termMonths").trim();
  const termMonths = term === "" ? null : /^\d+$/.test(term) ? Number(term) : NaN;
  if (Number.isNaN(termMonths)) return { problem: "The term must be a whole number of months, such as 12." };

  const scopeLines = [...form.keys()]
    .filter((key) => key.startsWith("mark:"))
    .map((key) => {
      const scopeLineId = key.slice("mark:".length);
      return { scopeLineId, mark: text(key) as ScopeLineMark, note: text(`note:${scopeLineId}`) };
    });

  return {
    bid: {
      uploadId: text(uploadField),
      receivedOn: text("receivedOn"),
      channel: text("channel") as BidChannel,
      amountCents,
      priceBasis: text("priceBasis") as PriceBasis,
      termMonths,
      startOn: text("startOn"),
      thirtyDayCancellation: text("thirtyDayCancellation") as BidStatement,
      generalLiability: text("generalLiability") as GeneralLiabilityCover,
      generalLiabilityExpiresOn: text("generalLiabilityExpiresOn"),
      workersComp: text("workersComp") as WorkersCompCover,
      workersCompExpiresOn: text("workersCompExpiresOn"),
      scopeLines,
      priceTerms: text("priceTerms"),
      beyondScope: text("beyondScope"),
      otherExclusions: text("otherExclusions"),
      licencesStated: text("licencesStated"),
      reason: text("reason"),
    },
  };
}
