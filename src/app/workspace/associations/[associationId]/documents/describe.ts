import { formatCalendarDate } from "@/lib/format";
import { describeMissing } from "@/server/association-documents/director-certification";
import type { DirectorStanding } from "@/server/association-documents/queries";

/** Where a director's certification stands (D-093), naming what a condominium director still needs (D-282) and each document's renewal (D-288). */
export function describeStanding(standing: DirectorStanding): string {
  switch (standing.kind) {
    case "pending":
      return standing.missing
        ? `Pending: ${describeMissing(standing.missing)} due ${formatCalendarDate(standing.dueOn)}`
        : `Pending: certificate due ${formatCalendarDate(standing.dueOn)}`;
    case "certified":
      // A condominium director's two documents each renew on their own (D-286, D-288).
      return standing.written
        ? `Certified. Written certification ${formatCalendarDate(standing.written.on)}, renewal due ${formatCalendarDate(standing.written.renewalDueOn)}. ` +
            `Education certificate ${formatCalendarDate(standing.certifiedOn)}, renewal due ${formatCalendarDate(standing.renewalDueOn)}`
        : `Certified ${formatCalendarDate(standing.certifiedOn)}. Renewal due ${formatCalendarDate(standing.renewalDueOn)}`;
    case "no_longer_serving":
      return `No longer serving from ${formatCalendarDate(standing.leftOn)}`;
  }
}
