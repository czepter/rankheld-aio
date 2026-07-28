import * as gscDailyPageRepo from "#server/repositories/gsc-daily-page.repo";
import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as pageRepo from "#server/repositories/page.repo";

import type { GscPropertyWithProject } from "#server/repositories/gsc-property.repo";
import type { PageRow } from "#server/repositories/page.repo";

/**
 * Thin service wrappers for server/workers/processors/page-discovery.ts.
 * The processor keeps its own sitemap-fetching, XML-parsing and
 * domain-matching logic; only the database-touching steps route through
 * here.
 */

export async function loadPropertyForDiscovery(
  projectGscPropertyId: number,
): Promise<GscPropertyWithProject | null> {
  return gscPropertyRepo.findByIdWithProject(projectGscPropertyId);
}

/**
 * Every distinct `pageUrl` that has appeared in `gsc_daily_page` for a
 * property. Moved verbatim from `extractUrlsFromGscDailyPage` in
 * server/workers/processors/page-discovery.ts, including its try/catch +
 * `[]`-on-error fallback.
 */
export async function extractUrlsFromGscDailyPage(
  projectGscPropertyId: number,
): Promise<string[]> {
  try {
    return await gscDailyPageRepo.distinctPageUrlsByPropertyId(
      projectGscPropertyId,
    );
  } catch (error) {
    console.error(
      `[pageDiscovery] Error extracting URLs from GSC daily page:`,
      error,
    );
    return [];
  }
}

export async function findPageByUrl(
  projectId: number,
  url: string,
): Promise<PageRow | null> {
  return pageRepo.findByProjectAndUrl(projectId, url);
}

export async function createPage(values: {
  projectId: number;
  url: string;
  firstSeenDate: string;
  lastSeenDate: string;
}): Promise<void> {
  await pageRepo.insertPage(values);
}

export async function touchPageLastSeen(
  pageId: number,
  lastSeenDate: string,
): Promise<void> {
  await pageRepo.updateLastSeenDate(pageId, lastSeenDate);
}

/**
 * Backfills `pageId` onto every GSC page-level table row (`gsc_daily_page`,
 * `gsc_daily_query_page`, `gsc_daily_page_country`) for a property+url once
 * the corresponding `pages` row exists. Moved verbatim from the identical
 * three-`db.update(...)` block in
 * server/workers/processors/page-discovery.ts.
 */
export async function linkDiscoveredPageToGscRows(
  projectGscPropertyId: number,
  url: string,
  pageId: number,
): Promise<void> {
  await gscDailyPageRepo.linkPageId(projectGscPropertyId, url, pageId);
  await gscDailyQueryRepo.linkPageId(projectGscPropertyId, url, pageId);
  await gscDailyPageRepo.linkPageIdCountry(projectGscPropertyId, url, pageId);
}
