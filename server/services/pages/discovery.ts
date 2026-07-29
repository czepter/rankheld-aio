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
  // The `catch { console.error(...); return []; }` that used to be here made
  // a transient database error indistinguishable from a genuine "this
  // property has no GSC pages yet": both produced `[]`, the run reported
  // success, and nothing downstream could tell the difference. That is
  // exactly how the rendering-detect outage stayed invisible for as long as
  // it did -- a query that threw on every single call read as an empty
  // result for months.
  //
  // A database error here is transient, so letting it propagate is what puts
  // the job back on the queue with backoff instead of writing a confidently
  // wrong "0 URLs discovered".
  return gscDailyPageRepo.distinctPageUrlsByPropertyId(projectGscPropertyId);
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

/**
 * Batched form of `linkDiscoveredPageToGscRows` for an entire
 * page-discovery run: one UPDATE per GSC page-level table (three total)
 * instead of three per discovered URL. server/workers/processors/
 * page-discovery.ts used to call `linkDiscoveredPageToGscRows` once per URL
 * in a loop, which fired 3 unbounded `UPDATE ... WHERE propertyId = ? AND
 * pageUrl = ?` statements per URL — cost scaled with
 * `urlsToProcess.length` times every hypertable chunk the property has ever
 * had. Batching removes the per-URL multiplier: each table is now
 * Append-scanned once per run, not once per URL. Same `pageId` ends up on
 * the same rows either way, so this does not change results.
 */
export async function linkDiscoveredPagesToGscRows(
  projectGscPropertyId: number,
  urlToPageId: ReadonlyMap<string, number>,
): Promise<void> {
  await gscDailyPageRepo.linkPageIdBatch(projectGscPropertyId, urlToPageId);
  await gscDailyQueryRepo.linkPageIdBatch(projectGscPropertyId, urlToPageId);
  await gscDailyPageRepo.linkPageIdCountryBatch(
    projectGscPropertyId,
    urlToPageId,
  );
}
