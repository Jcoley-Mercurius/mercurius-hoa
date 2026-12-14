import type { Metadata } from "next";
import Link from "next/link";

import { formatCalendarDate, formatFileSize } from "@/lib/format";
import type { Words } from "@/lib/words";
import type { GoverningChapter } from "@/server/associations/governing-chapter";
import { certificateKindLabel, describeNone, documentDateLabel } from "@/lib/association-documents";
import {
  ownerAssociationDocuments,
  type OwnerDocument,
  type OwnerDocumentSection,
  type OwnerFiscalYear,
} from "@/server/owner-area/association-documents";
import type { OwnerContract } from "@/server/owner-area/contracts";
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
 * go by director (D-093). Contracts and bids leads to the current contracts
 * and the Bid Lists, and lists any list of bids from the previous website (D-145);
 * a Contract flagged for director and officer contracts or conflict-of-interest
 * documents is listed in that section too (D-096). The sections are the
 * governing chapter's catalog (D-266). An empty section says "None as of
 * <date>", a condominium's "None exists" or "Not applicable" with its reason,
 * or "Not yet posted". Never who published or authorised a document.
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
        The documents Florida law requires {site.displayName} to post for {site.words.parcelOwners} (
        {site.chapter === "718" ? "§ 718.111(12)(g)" : "§ 720.303(4)(b)"}), in the order the law lists them, followed by other
        documents the Association chooses to post.
      </p>
      {sections.map((section) => (
        <DocumentSection key={section.info.section} section={section} words={site.words} chapter={site.chapter} />
      ))}
    </OwnerAreaFrame>
  );
}

function DocumentSection({
  section: { info, documents, none, bidListCount, contractCount, contracts, fiscalYears, directors },
  words,
  chapter,
}: {
  section: OwnerDocumentSection;
  words: Words;
  chapter: GoverningChapter;
}) {
  const headingId = `section-${info.section}`;
  return (
    <section aria-labelledby={headingId} className="mt-10 border-t border-border pt-6">
      <h2 id={headingId} className="text-2xl font-semibold">
        {info.heading}
        {info.citation && <span className="ml-2 text-base font-normal text-muted-foreground">{info.citation}</span>}
      </h2>
      {info.generated ? (
        <>
          <p className="mt-3 max-w-prose">
            <Link href="/owner-area/contracts">Current contracts</Link>:{" "}
            {contractCount
              ? `${contractCount} current ${contractCount === 1 ? "contract" : "contracts"} under which the Association or its ${words.parcelOwners} have an obligation.`
              : "none listed."}
          </p>
          {bidListCount ? (
            <p className="mt-3 max-w-prose">
              <Link href="/owner-area/bid-lists">Bid Lists</Link>: the Bids received for the Association&apos;s contracts,
              {chapter === "718" && " with a Bid Summary of each Bid over $500,"} for 12 months after bidding closed.
            </p>
          ) : null}
          {documents.length > 0 && (
            <ul className="mt-3 space-y-4" aria-label="Bids received before this website">
              {documents.map((document) => (
                <li key={document.documentVersionId}>
                  <PostedDocument document={document} dated="Bidding closed" />
                </li>
              ))}
            </ul>
          )}
        </>
      ) : contracts && contracts.length > 0 && documents.length === 0 ? (
        <FlaggedContracts contracts={contracts} />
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
                    <PostedDocument
                      document={certificate}
                      dated={certificate.certificateKind === "written_certification" ? "Signed" : "Completed"}
                    />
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
              <PostedDocument document={document} dated={documentDateLabel(info.section)} />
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
        <p className="mt-3">{none ? `${describeNone(none)}.` : "Not yet posted."}</p>
      )}
      {contracts && contracts.length > 0 && documents.length > 0 && <FlaggedContracts contracts={contracts} />}
    </section>
  );
}

/** The Contracts flagged for j or k (D-096), each with its document when Published. */
function FlaggedContracts({ contracts }: { contracts: OwnerContract[] }) {
  return (
    <ul className="mt-3 space-y-4">
      {contracts.map((contract) => (
        <li key={contract.contractId}>
          <p className="font-semibold">
            {contract.party}: {contract.subject}
          </p>
          {contract.document ? (
            <p>
              <a href={`/owner-area/contracts/${contract.document.publicationId}`}>
                Contract<span className="sr-only"> with {contract.party}</span>
              </a>{" "}
              (PDF, {formatFileSize(contract.document.sizeBytes)}). Posted {formatCalendarDate(contract.document.postedOn)}.
            </p>
          ) : (
            <p>The contract document is not yet posted.</p>
          )}
          <p className="text-muted-foreground">
            From {formatCalendarDate(contract.startsOn)}
            {contract.endsOn ? ` to ${formatCalendarDate(contract.endsOn)}` : ", no fixed end date"}.
          </p>
        </li>
      ))}
    </ul>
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
  dated?: string;
}) {
  return (
    <>
      {document.posted.kind === "link" ? (
        <>
          <a href={document.posted.link} className="font-semibold" rel="noopener noreferrer">
            {document.title}
          </a>{" "}
          (link to the recording)
        </>
      ) : (
        <>
          <a href={`/owner-area/documents/${document.documentVersionId}`} className="font-semibold">
            {document.title}
          </a>{" "}
          ({document.posted.kind === "pdf" ? "PDF" : "file"}, {formatFileSize(document.posted.sizeBytes)})
        </>
      )}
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
