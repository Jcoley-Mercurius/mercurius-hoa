import type { Metadata } from "next";
import Link from "next/link";

import { formatCalendarDate, formatFileSize } from "@/lib/format";
import { certificateKindLabel } from "@/lib/association-documents";
import {
  ownerAssociationDocuments,
  type OwnerDocument,
  type OwnerDocumentSection,
  type OwnerFiscalYear,
} from "@/server/owner-area/association-documents";
import { ownerAreaServices } from "@/server/people/runtime";
import { publicSite } from "../../load";
import { NoAccess, OwnerAreaFrame } from "../../owner-area-frame";
import { requireVisitor } from "../../owner-session";

export const metadata: Metadata = { title: "Association documents" };

type Props = { params: Promise<{ subdomain: string }> };

/**
 * The Association documents (D-085, D-095, D-100; § 720.303(4)(b)1 a–k, (4)(c)):
 * every section heading, always, in statutory order, then Other documents. Each
 * posted document shows its title, its own date, "Posted <date>" or "Updated
 * <date>" and a download, with its amendments under it in date order. An expired
 * insurance policy is marked "Expired <date>". Budgets and financial reports go
 * by fiscal year, the leading year first and then "Earlier years" back 7 years,
 * with a proposed budget as "Proposed <year>" (D-098). Director certifications
 * go by director (D-093).
 * An empty section says "None as of <date>" or "Not yet posted". Never who
 * published or authorised a document.
 */
export default async function AssociationDocumentsPage({ params }: Props) {
  const { subdomain } = await params;
  const site = await publicSite(subdomain);
  const visitor = await requireVisitor(site, "/owner-area/documents");
  if (visitor.kind === "no-access") return <NoAccess site={site} suspended={visitor.suspended} />;
  const { database, clock } = ownerAreaServices();
  const sections = await ownerAssociationDocuments(database, site.associationId, clock.now());

  return (
    <OwnerAreaFrame subdomain={subdomain} site={site} visitor={visitor} current="/owner-area/documents">
      <h1 className="text-3xl font-semibold">Association documents</h1>
      <p className="mt-4 max-w-prose">
        The documents Florida law requires {site.displayName} to post for Parcel Owners (§ 720.303(4)(b)), in the order
        the law lists them, followed by other documents the Association chooses to post.
      </p>
      {sections.map((section) => (
        <DocumentSection key={section.info.section} section={section} />
      ))}
    </OwnerAreaFrame>
  );
}

function DocumentSection({
  section: { info, documents, noneAsOf, bidListCount, fiscalYears, directors },
}: {
  section: OwnerDocumentSection;
}) {
  const headingId = `section-${info.section}`;
  return (
    <section aria-labelledby={headingId} className="mt-10 border-t border-border pt-6">
      <h2 id={headingId} className="text-2xl font-semibold">
        {info.heading}
        {info.citation && <span className="ml-2 text-base font-normal text-muted-foreground">{info.citation}</span>}
      </h2>
      {info.generated ? (
        bidListCount ? (
          <p className="mt-3 max-w-prose">
            <Link href="/owner-area/bid-lists">Bid Lists</Link>: the Bids received for the Association&apos;s contracts,
            for 12 months after bidding closed.
          </p>
        ) : (
          <p className="mt-3">Not yet posted.</p>
        )
      ) : documents.length > 0 && fiscalYears ? (
        <FiscalYears headingId={headingId} what={info.section === "budgets" ? "budget" : "financial report"} {...fiscalYears} />
      ) : documents.length > 0 && directors ? (
        <ul className="mt-3 space-y-6">
          {directors.map((director) => (
            <li key={director.name}>
              <h3 className="text-xl font-semibold">{director.name}</h3>
              <ul className="mt-2 space-y-3">
                {director.certificates.map((certificate) => (
                  <li key={certificate.documentVersionId}>
                    <p className="text-muted-foreground">{certificateKindLabel(certificate.certificateKind!)}</p>
                    <PostedDocument document={certificate} dated="Completed" />
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      ) : documents.length > 0 ? (
        <ul className="mt-3 space-y-4">
          {documents.map((document) => (
            <li key={document.documentVersionId}>
              <PostedDocument document={document} dated={info.section === "retention_rules" ? "Adopted by the Board" : "Dated"} />
              {document.amendments.length > 0 && (
                <>
                  <p className="mt-3 font-semibold" id={`amendments-${document.documentVersionId}`}>
                    Amendments
                  </p>
                  <ul
                    aria-labelledby={`amendments-${document.documentVersionId}`}
                    className="mt-2 space-y-3 border-l-4 border-border pl-4"
                  >
                    {document.amendments.map((amendment) => (
                      <li key={amendment.documentVersionId}>
                        <PostedDocument document={amendment} />
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3">{noneAsOf ? `None as of ${formatCalendarDate(noneAsOf)}.` : "Not yet posted."}</p>
      )}
    </section>
  );
}

function FiscalYears({
  headingId,
  what,
  current,
  earlier,
}: {
  headingId: string;
  what: string;
  current: OwnerFiscalYear[];
  earlier: OwnerFiscalYear[];
}) {
  return (
    <>
      <ul className="mt-3 space-y-4">
        {current.map((year) => (
          <FiscalYear key={year.fiscalYear} year={year} what={what} />
        ))}
      </ul>
      {earlier.length > 0 && (
        <>
          <h3 id={`${headingId}-earlier`} className="mt-6 text-xl font-semibold">
            Earlier years
          </h3>
          <ul aria-labelledby={`${headingId}-earlier`} className="mt-3 space-y-4">
            {earlier.map((year) => (
              <FiscalYear key={year.fiscalYear} year={year} what={what} />
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function FiscalYear({ year, what }: { year: OwnerFiscalYear; what: string }) {
  const shown = year.adopted ?? year.proposed;
  return (
    <li>
      <p className="font-semibold">
        {year.proposed ? `Proposed ${year.fiscalYear}` : `Fiscal year ${year.fiscalYear}`}{" "}
        <span className="font-normal text-muted-foreground">({year.months})</span>
      </p>
      {shown ? <PostedDocument document={shown} /> : <p>The {what} for this year is not yet posted.</p>}
    </li>
  );
}

/** A posted document: its download, its own date (a certificate's completion, the rules' adoption) and when it was posted. */
function PostedDocument({
  document,
  dated = "Dated",
}: {
  document: OwnerDocument;
  dated?: "Dated" | "Completed" | "Adopted by the Board";
}) {
  return (
    <>
      <a href={`/owner-area/documents/${document.documentVersionId}`} className="font-semibold">
        {document.title}
      </a>{" "}
      (PDF, {formatFileSize(document.sizeBytes)})
      {document.expiredOn && (
        <p className="font-semibold text-problem">Expired {formatCalendarDate(document.expiredOn)}.</p>
      )}
      <p className="text-muted-foreground">
        {dated} {formatCalendarDate(document.documentDate)}. {document.updated ? "Updated" : "Posted"}{" "}
        {formatCalendarDate(document.postedOn)}.
      </p>
    </>
  );
}
