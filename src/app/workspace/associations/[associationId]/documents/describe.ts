import { formatCalendarDate } from "@/lib/format";
import type { DirectorStanding } from "@/server/association-documents/queries";

/** Where a director's certification stands (D-093). */
export function describeStanding(standing: DirectorStanding): string {
  switch (standing.kind) {
    case "pending":
      return `Pending: certificate due ${formatCalendarDate(standing.dueOn)}`;
    case "certified":
      return `Certified ${formatCalendarDate(standing.certifiedOn)}. Renewal due ${formatCalendarDate(standing.renewalDueOn)}`;
    case "no_longer_serving":
      return `No longer serving from ${formatCalendarDate(standing.leftOn)}`;
  }
}

