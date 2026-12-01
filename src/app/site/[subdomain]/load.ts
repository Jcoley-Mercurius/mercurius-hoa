import { notFound } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";

import { getDatabase } from "@/server/db/database";
import { loadPublicSite, type PublicSite } from "@/server/site/public-site";

/** The Public Site for a subdomain, read once per request; anything not live is a 404. */
export const publicSite = cache(async (subdomain: string): Promise<PublicSite> => {
  await connection();
  const site = await loadPublicSite(getDatabase(), subdomain);
  if (!site) notFound();
  return site;
});
