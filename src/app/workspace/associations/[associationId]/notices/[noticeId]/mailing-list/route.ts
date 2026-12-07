import { exportMailingList } from "@/server/notices/exports";
import { getPdfRenderer } from "@/server/pdf/runtime";
import { pdfExport } from "../../pdf-export";

/**
 * The mailing list for a published Notice (D-079, D-061): every owner on the
 * Roster with their mailing address, and consented notice e-mails only when the
 * Manager includes them. Logged, saying which.
 */
export async function POST(request: Request, { params }: { params: Promise<{ associationId: string; noticeId: string }> }) {
  const { associationId, noticeId } = await params;
  const form = await request.formData();
  return pdfExport(exportMailingList(getPdfRenderer()), {
    associationId,
    noticeId,
    includeEmails: form.get("includeEmails") === "on",
  });
}
