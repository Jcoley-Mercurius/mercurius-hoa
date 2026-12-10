import type { PublicSite } from "@/server/site/public-site";

/** The Management Firm's business contact details (D-066), as the homepage and Accessibility page show them. */
export function FirmAddress({ firm, className }: { firm: PublicSite["firm"]; className?: string }) {
  return (
    <address className={`not-italic ${className ?? ""}`}>
      <p className="font-semibold">{firm.name}</p>
      {firm.address && <p className="whitespace-pre-line">{firm.address}</p>}
      {firm.phone && (
        <p>
          Telephone: <a href={`tel:${firm.phone.replace(/[^\d+]/g, "")}`}>{firm.phone}</a>
        </p>
      )}
      {firm.email && (
        <p>
          E-mail: <a href={`mailto:${firm.email}`}>{firm.email}</a>
        </p>
      )}
    </address>
  );
}
