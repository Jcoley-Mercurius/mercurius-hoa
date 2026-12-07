import { printNotice } from "@/server/notices/exports";
import { getPdfRenderer } from "@/server/pdf/runtime";
import { pdfExport } from "../../pdf-export";

/** The printable Notice (D-079, D-129): the latest published version, for posting in the community and for mailing. Logged. */
export async function POST(_request: Request, { params }: { params: Promise<{ associationId: string; noticeId: string }> }) {
  const { associationId, noticeId } = await params;
  return pdfExport(printNotice(getPdfRenderer()), { associationId, noticeId });
}
