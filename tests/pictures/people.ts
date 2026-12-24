/** What world.ts makes and take.spec.ts signs in with. Fictional, in a database made for one run. */

export const MANAGER_EMAIL = "avery.manager@test.invalid";
export const OWNER_718_EMAIL = "ada.lovelace@test.invalid";
/** A staff login needs an address at the Mercurius e-mail domain (D-126). Nothing is sent to it. */
export const STAFF_EMAIL = "e2e-pictures@mercuriusmarketplace.com";

export interface World {
  /** Ids and link tokens, by the names the screens' paths use. */
  places: Record<string, string>;
  /** The parts that couldn't be made, and why. */
  problems: string[];
}
