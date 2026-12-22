import { BidComparisonTable } from "@/components/bid-comparison-table";
import { APPENDIX_HEADING, APPENDIX_STATEMENT, DOCUMENTS_HEADING, type BoardPacket, type PacketBid, type PacketBidRequest } from "./packet";

/**
 * The Board Packet as one self-contained HTML page for the renderer (D-054,
 * D-129): the same comparison table component as the Workspace screen, laid out
 * for paper by the print stylesheet below. Headings make the PDF's bookmarks
 * (D-160); each part starts on a new page, and each printed page of the Bid
 * Comparison is a landscape page of four Vendors with the Scope Line column.
 * The appendix's divider page ends it: the Bids' files go in after it (D-161).
 * A § never ends a line: the space after it doesn't break (#221).
 */
export async function boardPacketHtml(packet: BoardPacket): Promise<string> {
  // Loaded when called: Next keeps react-dom/server out of the server-component graph's static imports.
  const { renderToStaticMarkup } = await import("react-dom/server");
  return `<!DOCTYPE html>${renderToStaticMarkup(<BoardPacketDocument packet={packet} />).replaceAll("§ ", "§\u00a0")}`;
}

export function BoardPacketDocument({ packet }: { packet: BoardPacket }) {
  const { cover } = packet;
  return (
    <html lang={packet.language}>
      {/* A standalone document printed by Chromium, never a Next page, so it has its own head. */}
      {/* eslint-disable-next-line @next/next/no-head-element */}
      <head>
        <meta charSet="utf-8" />
        <title>{packet.title}</title>
        <style dangerouslySetInnerHTML={{ __html: printStylesheet(packet.footer) }} />
      </head>
      <body>
        <main>
          <section className="cover" aria-labelledby="cover-heading">
            <p className="kicker">{cover.associationName}</p>
            <h1 id="cover-heading">Board Packet</h1>
            <p className="meeting">
              {cover.meeting}: {cover.when}
            </p>
            <dl className="facts">
              <dt>Place</dt>
              <dd>{cover.place}</dd>
              {cover.remoteJoining && (
                <>
                  <dt>Joining remotely</dt>
                  <dd>{cover.remoteJoining}</dd>
                </>
              )}
              {cover.facts.map((fact) => (
                <Fact key={fact.label} label={fact.label} value={fact.value} />
              ))}
            </dl>
            {cover.stamps.length > 0 && (
              <>
                <h2>Bid Requests on the agenda</h2>
                <ul className="stamps">
                  {cover.stamps.map((stamp) => (
                    <li key={stamp.bidRequest}>
                      <strong>{stamp.bidRequest}:</strong> {stamp.stamp}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>

          <section className="part" aria-labelledby="agenda-heading">
            <h2 id="agenda-heading">Agenda</h2>
            <p>The agenda as the Notice published it.</p>
            <ol className="agenda">
              {packet.agenda.map((item) => (
                // Only inline content in a list item: PDF/UA lets a list item hold a label and a body, no blocks.
                <li key={item.position}>
                  <span className="item-title">{item.title}</span>
                  {item.description && <span className="line pre">{item.description}</span>}
                  {item.statements.map((statement) => (
                    <span key={statement.label} className="line pre">
                      <strong>{statement.label}:</strong> {statement.text}
                    </span>
                  ))}
                  {item.inPacket.length > 0 && (
                    <span className="line in-packet">In this packet: {item.inPacket.join("; ")}</span>
                  )}
                </li>
              ))}
            </ol>
          </section>

          {packet.documents.length > 0 && (
            <section className="part" aria-labelledby="documents-heading">
              <h2 id="documents-heading">{DOCUMENTS_HEADING}</h2>
              <p>
                The documents uploaded against the agenda for the Board, as uploaded. Each follows this list in order, with
                its own bookmark. They are as supplied, so they may not be accessible.
              </p>
              <table className="documents">
                <caption>Documents for the Board, in agenda order</caption>
                <thead>
                  <tr>
                    <th scope="col">Document</th>
                    <th scope="col">Agenda Item</th>
                    <th scope="col">Version</th>
                    <th scope="col">Where</th>
                  </tr>
                </thead>
                <tbody>
                  {packet.documents.map((document) => (
                    <tr key={document.number}>
                      <th scope="row">
                        {document.number}. {document.title}
                      </th>
                      <td>{document.agendaItem}</td>
                      <td>{document.version}</td>
                      <td>{document.where}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          {packet.bidRequests.map((request) => (
            <BidRequestSection key={request.number} request={request} />
          ))}

          {packet.appendix.length > 0 && <AppendixDivider bids={packet.appendix} />}
        </main>
      </body>
    </html>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </>
  );
}

function BidRequestSection({ request }: { request: PacketBidRequest }) {
  const id = `bid-request-${request.number}`;
  return (
    <section className="part bid-request" aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`}>
        Section {request.number}: {request.heading}
      </h2>
      <p>Agenda Item: {request.agendaItem}</p>
      <p className="stamp">{request.stamp}</p>
      <dl className="facts">
        {request.summary.map((fact) => (
          <Fact key={fact.label} label={fact.label} value={fact.value} />
        ))}
        <dt>Competitive Bids required?</dt>
        <dd>
          {request.competitiveBids.answer}, as the Manager answered. {request.competitiveBids.figure}
        </dd>
        <dt>Current Contract</dt>
        <dd>{request.currentContract}</dd>
      </dl>

      <h3>How each Candidate responded</h3>
      <p>{request.inComparison}</p>
      {request.responses.length > 0 && (
        <ul className="responses">
          {request.responses.map((response) => (
            <li key={response.candidate}>
              <strong>{response.candidate}</strong> ({response.source}): {response.response}
              {response.referralFee && <span className="referral-fee">{response.referralFee}</span>}
            </li>
          ))}
        </ul>
      )}
      {request.referralDisclosure && (
        <>
          <h3 className="disclosure">Referral disclosure</h3>
          <p>{request.referralDisclosure}</p>
        </>
      )}
      <p className="statement">{request.statement}</p>

      {request.noBidsYet && <p>{request.noBidsYet}</p>}
      {request.comparisonPages.map((page) => (
        <section key={page.page} className="landscape" aria-labelledby={`${id}-comparison-${page.page}`}>
          <h3 id={`${id}-comparison-${page.page}`}>
            Bid Comparison: {request.heading}
            {page.pageCount > 1 && `, Vendors ${page.firstVendor} to ${page.lastVendor} of ${page.vendorCount}`}
          </h3>
          <p className="stamp">{request.stamp}</p>
          <BidComparisonTable
            caption={`Bids for ${request.heading}, Vendors ${page.firstVendor} to ${page.lastVendor} of ${page.vendorCount} in alphabetical order`}
            vendors={page.vendors}
            scopeRows={page.scopeRows}
            summaryRows={page.summaryRows}
            original={(cell) =>
              cell.lines.map((line, index) => (
                <span key={index} className="block">
                  {line}
                </span>
              ))
            }
          />
        </section>
      ))}

      <h3>Manager&apos;s overall note</h3>
      {request.overallNote ? (
        <div className="note">
          <blockquote className="pre">{request.overallNote.text}</blockquote>
          <p>Note by {request.overallNote.writtenBy}</p>
        </div>
      ) : (
        <p>No overall note.</p>
      )}
    </section>
  );
}

/** The appendix's divider page: what follows it, and that it is as the Vendors supplied it (D-161). */
function AppendixDivider({ bids }: { bids: readonly PacketBid[] }) {
  return (
    <section className="part" aria-labelledby="appendix-heading">
      <h2 id="appendix-heading">{APPENDIX_HEADING}</h2>
      <p>{APPENDIX_STATEMENT}</p>
      <table className="appendix">
        <caption>Bids in the appendix, by section then Vendor</caption>
        <thead>
          <tr>
            <th scope="col">Bid</th>
            <th scope="col">Bid Request</th>
            <th scope="col">Version</th>
            <th scope="col">Received</th>
            <th scope="col">Where</th>
          </tr>
        </thead>
        <tbody>
          {bids.map((bid) => (
            <tr key={bid.number}>
              <th scope="row">
                {bid.number}. {bid.vendor}
              </th>
              <td>{bid.section}</td>
              <td>{bid.version}</td>
              <td>{bid.received}</td>
              <td>{bid.where}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/**
 * The packet's print stylesheet: US Letter portrait, landscape for the Bid
 * Comparison, and the L-21 footer in every page's bottom margin box, which
 * Chromium repeats on each page whatever its size.
 */
export function printStylesheet(footer: string): string {
  return `
@page {
  size: letter portrait;
  margin: 0.75in 0.7in 0.9in;
  @bottom-center {
    content: "${footer.replace(/["\\]/g, "\\$&")}";
    font: 9pt "Open Sans", "Liberation Sans", Arial, sans-serif;
    color: #333;
  }
}
@page landscape { size: letter landscape; margin: 0.6in 0.5in 0.8in; }
* { box-sizing: border-box; }
html { font: 10.5pt/1.4 "Open Sans", "Liberation Sans", Arial, sans-serif; color: #111; }
body { margin: 0; }
h1 { font-size: 26pt; margin: 0.2in 0 0.1in; }
h2 { font-size: 16pt; margin: 0 0 0.12in; }
h3 { font-size: 12.5pt; margin: 0.2in 0 0.08in; }
p { margin: 0 0 0.08in; }
.part { break-before: page; }
.kicker { font-size: 13pt; margin-top: 1in; }
.meeting { font-size: 14pt; font-weight: 600; }
.facts { display: grid; grid-template-columns: max-content 1fr; gap: 0.05in 0.25in; margin: 0.15in 0; }
.facts dt { font-weight: 700; }
.facts dd { margin: 0; white-space: pre-line; }
.stamp { display: inline-block; border: 1.5pt solid #111; padding: 0.04in 0.1in; font-weight: 700; }
.stamps, .responses, .statements { padding-left: 0.25in; }
.agenda { padding-left: 0.3in; }
.agenda > li { margin-bottom: 0.12in; }
.item-title { display: block; font-weight: 700; }
.line { display: block; margin-top: 0.03in; }
.in-packet { font-style: italic; }
.pre { white-space: pre-line; }
.disclosure { break-after: avoid; }
/* The comparison after it starts a new page, so what runs over would be alone on one (#221). */
.statement { margin-top: 0.12in; break-before: avoid; break-inside: avoid; }
.note { margin: 0; }
.note blockquote { margin: 0 0 0.05in; padding-left: 0.12in; border-left: 3pt solid #999; }
.block { display: block; }
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
table { width: 100%; border-collapse: collapse; }
caption { text-align: left; font-weight: 700; margin-bottom: 0.05in; }
th, td { border: 0.75pt solid #555; padding: 0.04in 0.06in; text-align: left; vertical-align: top; }
thead th, .comparison-group th { background: #e8e8e8; }
.landscape { page: landscape; }
.comparison-table { table-layout: fixed; font-size: 9pt; }
.comparison-table .comparison-corner, .comparison-table .comparison-label { width: 2.1in; }
/* On paper the corner's label shows: a cell with nothing painted in it drops out of the PDF's table structure. */
.comparison-corner .sr-only { position: static; width: auto; height: auto; margin: 0; overflow: visible; clip: auto; white-space: normal; }
.comparison-table tr { break-inside: avoid; }
.comparison-table thead { display: table-header-group; }
.comparison-source, .comparison-more { display: block; font-weight: 400; color: #333; }
.comparison-referral-fee, .referral-fee { display: block; font-weight: 400; font-size: 0.9em; }
.comparison-flag { display: block; }
.comparison-vendor span:first-child { display: block; font-size: 10pt; }
.whitespace-pre-line { white-space: pre-line; }
`;
}
