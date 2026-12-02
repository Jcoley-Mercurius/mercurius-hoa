import { unstable_cache } from "next/cache";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";

import { systemClock } from "@/server/clock/clock";
import { getDatabase } from "@/server/db/database";
import {
  arrangeNotices,
  loadPublicNotices,
  loadPublicSite,
  publicNoticesTag,
  type ArrangedNotices,
  type PublicNotice,
  type PublicSite,
} from "@/server/site/public-site";

/** The Public Site for a subdomain, read once per request; anything not live is a 404. */
export const publicSite = cache(async (subdomain: string): Promise<PublicSite> => {
  await connection();
  const site = await loadPublicSite(getDatabase(), subdomain);
  if (!site) notFound();
  return site;
});

/** How long the Notices Page's data may be cached; Publish and Withdraw purge it at once (D-119). */
const NOTICES_CACHE_SECONDS = 60;

/**
 * The site's published Notices, arranged as of now. The list is cached briefly
 * per Association and purged on Publish and Withdraw; which meetings are upcoming,
 * and which have left the page, is worked out on every request (D-131). The site itself is never cached, so a site taken
 * offline stops showing at once.
 */
export const publicNotices = cache(async (site: PublicSite): Promise<ArrangedNotices> => {
  const load = unstable_cache(
    async (associationId: string) => loadPublicNotices(getDatabase(), associationId),
    ["public-notices", site.associationId],
    { tags: [publicNoticesTag(site.associationId)], revalidate: NOTICES_CACHE_SECONDS },
  );
  // The cache keeps JSON, so times come back as strings.
  const notices: PublicNotice[] = (await load(site.associationId)).map((notice) => ({
    ...notice,
    publishedAt: new Date(notice.publishedAt),
    firstPublishedAt: new Date(notice.firstPublishedAt),
    previousVersions: notice.previousVersions.map((version) => ({ ...version, publishedAt: new Date(version.publishedAt) })),
    withdrawal: notice.withdrawal && { ...notice.withdrawal, withdrawnAt: new Date(notice.withdrawal.withdrawnAt) },
  }));
  return arrangeNotices(notices, systemClock.now(), site.timeZone);
});
