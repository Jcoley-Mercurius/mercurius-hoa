import type { Metadata } from "next";
import Link from "next/link";

import { formatCalendarDate, formatFileSize } from "@/lib/format";
import { ownerAssociationDocuments, type OwnerDocument, type OwnerDocumentSection } from "@/server/owner-area/association-documents";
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
 * insurance policy is marked "Expired <date>".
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

function DocumentSection({ section: { info, documents, noneAsOf, bidListCount } }: { section: OwnerDocumentSection }) {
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
      ) : documents.length > 0 ? (
        <ul className="mt-3 space-y-4">
          {documents.map((document) => (
            <li key={document.documentVersionId}>
              <PostedDocument document={document} />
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

function PostedDocument({ document }: { document: OwnerDocument }) {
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
        Dated {formatCalendarDate(document.documentDate)}. {document.updated ? "Updated" : "Posted"}{" "}
        {formatCalendarDate(document.postedOn)}.
      </p>
    </>
  );
}
