import type { ReactNode } from "react";

import type { ComparisonCell, ComparisonRow, ComparisonVendor } from "@/server/bid-requests/bid-comparison";

/** An original Bid cell, which has its file. */
export type OriginalBidCell = ComparisonCell & { fileId: string };

/**
 * The Bid Comparison table (D-051 to D-053), shared by the Workspace screen and
 * the Board Packet (D-054, D-129): Scope Lines down the side, the Vendors across
 * in the order given, then the summary rows. Each element carries a plain class
 * name as well as its screen styling, so the packet's print stylesheet can lay
 * it out for paper without Tailwind.
 *
 * The screen passes every Vendor; the packet passes one printed page of them.
 */
export function BidComparisonTable({
  caption,
  captionId,
  vendors,
  scopeRows,
  summaryRows,
  original,
}: {
  caption: string;
  captionId?: string;
  vendors: readonly ComparisonVendor[];
  scopeRows: readonly ComparisonRow[];
  summaryRows: readonly ComparisonRow[];
  /** How the original Bid cell shows its file: a link on screen, words on paper. */
  original: (cell: OriginalBidCell) => ReactNode;
}) {
  const span = vendors.length + 1;
  return (
    <table className="comparison-table w-full border-collapse text-left align-top">
      <caption id={captionId} className="sr-only">
        {caption}
      </caption>
      <thead>
        <tr className="border-b-2 border-border bg-white">
          <td className="comparison-corner w-56 p-3">
            <span className="sr-only">Item</span>
          </td>
          {vendors.map((vendor) => (
            <th key={vendor.candidateId} scope="col" className="comparison-vendor min-w-56 p-3 align-top">
              <span className="block text-lg">{vendor.businessName}</span>
              <span className="comparison-source block font-normal">{vendor.source}</span>
              {vendor.referralFee && (
                <span className="comparison-referral-fee mt-1 block text-sm font-normal">{vendor.referralFee}</span>
              )}
            </th>
          ))}
        </tr>
      </thead>
      <RowGroup title="Scope Lines" rows={scopeRows} span={span} original={original} />
      <RowGroup title="The Bids" rows={summaryRows} span={span} original={original} />
    </table>
  );
}

function RowGroup({
  title,
  rows,
  span,
  original,
}: {
  title: string;
  rows: readonly ComparisonRow[];
  span: number;
  original: (cell: OriginalBidCell) => ReactNode;
}) {
  return (
    <tbody>
      <tr className="comparison-group border-b border-border bg-white">
        <th scope="rowgroup" colSpan={span} className="p-3 text-lg">
          {title}
        </th>
      </tr>
      {rows.map((row) => (
        <tr key={row.key} className="border-b border-border">
          <th scope="row" className="comparison-label p-3 align-top">
            {row.label}
          </th>
          {row.cells.map((cell, index) => (
            <td key={index} className="p-3 align-top">
              <Cell cell={cell} original={original} />
            </td>
          ))}
        </tr>
      ))}
    </tbody>
  );
}

function Cell({
  cell,
  original,
}: {
  cell: ComparisonCell;
  original: (cell: OriginalBidCell) => ReactNode;
}) {
  return (
    <>
      {cell.fileId
        ? original({ ...cell, fileId: cell.fileId })
        : cell.lines.map((line, index) => (
            <span
              key={index}
              className={
                index === 0
                  ? "block whitespace-pre-line"
                  : "comparison-more mt-1 block whitespace-pre-line text-muted-foreground"
              }
            >
              {line}
            </span>
          ))}
      {cell.writtenBy && <span className="comparison-more mt-1 block text-muted-foreground">Note by {cell.writtenBy}</span>}
      {cell.flags.map((flag) => (
        <strong key={flag} className="comparison-flag mt-1 block">
          {flag}
        </strong>
      ))}
    </>
  );
}
