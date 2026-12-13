import type { PublicSite } from "@/server/site/public-site";

/**
 * The refusal a login without access sees (D-018): a tenant, another resident,
 * a former owner, or a Manager who owns nothing here.
 */
export function noAccessMessage(site: PublicSite): string {
  return (
    `This login doesn't have access to the ${site.displayName} Owner Area. ` +
    `The Owner Area is only for ${site.words.parcelOwners} on the Association's Roster, so tenants and other residents can't have access. ` +
    `If you own a ${site.words.parcel} here, contact ${site.firm.name}.`
  );
}

/** What a suspended login sees (D-060). The Manager's reason is theirs, not shown here. */
export function suspendedMessage(site: PublicSite): string {
  return (
    `This login's access to the ${site.displayName} Owner Area has been suspended by the Association's management. ` +
    `To ask about it, contact ${site.firm.name}.`
  );
}
