import * as gscDailyPageRepo from "#server/repositories/gsc-daily-page.repo";
import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as pageRepo from "#server/repositories/page.repo";
import * as projectSitemapRepo from "#server/repositories/project-sitemap.repo";
import { splitDateRangeIntoWindows } from "#server/utils/date-window";

import type { GscPropertyWithProject } from "#server/repositories/gsc-property.repo";
import type {
  NewPageInsert,
  PageRow,
  UpsertedPageRow,
} from "#server/repositories/page.repo";

export type { UpsertedPageRow } from "#server/repositories/page.repo";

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

/**
 * Which sitemaps the crawler reads for a project, given the usual candidates:
 * a sitemap the user ignored or removed is left out, and one added by hand is
 * added. `only` narrows the result to those sitemaps (a refresh of one).
 */
export async function chooseSitemapsToRead(
  projectId: number,
  usual: string[],
  only?: string[],
): Promise<string[]> {
  const decisions = await projectSitemapRepo.findByProjectId(projectId);
  const skipped = new Set(
    decisions.filter((row) => row.state !== "active").map((row) => row.url),
  );
  const manual = decisions
    .filter((row) => row.origin === "manual" && row.state === "active")
    .map((row) => row.url);

  const candidates = only ?? [...usual, ...manual];
  return [...new Set(candidates)].filter((url) => !skipped.has(url));
}

export async function findPageByUrl(
  projectId: number,
  url: string,
): Promise<PageRow | null> {
  return pageRepo.findByProjectAndUrl(projectId, url);
}

/**
 * Bulk-loads existing pages for `(projectId, urls)` as a `url -> PageRow` map
 * so discovery avoids per-URL lookups.
 */
export async function findPagesByUrls(
  projectId: number,
  urls: string[],
): Promise<Map<string, PageRow>> {
  const rows = await pageRepo.findByProjectAndUrls(projectId, urls);
  return new Map(rows.map((row) => [row.url, row]));
}

export async function createPage(values: {
  projectId: number;
  url: string;
  firstSeenDate: string;
  lastSeenDate: string;
}): Promise<void> {
  await pageRepo.insertPage(values);
}

export async function upsertDiscoveredPages(
  values: NewPageInsert[],
): Promise<UpsertedPageRow[]> {
  return pageRepo.upsertPagesBatch(values);
}

export async function touchPageLastSeen(
  pageId: number,
  lastSeenDate: string,
): Promise<void> {
  await pageRepo.updateLastSeenDate(pageId, lastSeenDate);
}

export async function touchPagesLastSeen(
  projectId: number,
  pageIds: number[],
  lastSeenDate: string,
): Promise<void> {
  await pageRepo.updateLastSeenDateBatch(projectId, pageIds, lastSeenDate);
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
 * How much history one page-id backfill statement covers.
 *
 * The GSC tables are chunked at 7 days (0003_gsc_hypertables_p2.sql), so 90
 * days is ~14 chunks in a single Append against ~104 for a two-year property
 * unbounded. The `53200 out_of_memory` failures this database has hit are
 * about peak concurrent chunks in ONE statement, not total work — so the same
 * rows get touched either way, at a fraction of the peak. 90 also matches the
 * lookback convention used throughout this codebase.
 */
const PAGE_LINK_WINDOW_DAYS = 90;

async function linkInWindows(
  earliest: string | null,
  today: string,
  link: (window: { startDate: string; endDate: string }) => Promise<void>,
): Promise<void> {
  if (!earliest) return;

  for (const window of splitDateRangeIntoWindows(
    earliest,
    today,
    PAGE_LINK_WINDOW_DAYS,
  )) {
    await link(window);
  }
}

/**
 * Backfills `pages.id` onto every GSC page-level row that mentions a
 * discovered URL, across the property's whole history, one bounded window at
 * a time.
 *
 * Two problems, two fixes, and they are separate:
 *
 * 1. This used to run per discovered URL — 3 statements each — so cost scaled
 *    with `urlsToProcess.length` times every chunk. The `CASE ... WHEN`
 *    batching in the repositories removed that multiplier.
 * 2. Each of those statements was still UNBOUNDED. It has no natural `date`
 *    predicate, because "every row mentioning this URL" spans all of history,
 *    so the planner opened every chunk at once. Windowing is what fixes that,
 *    and it is why a plain date floor would have been wrong instead: the sync
 *    write path (`upsertDailyPageRows`) never sets `page_id`, so a GSC
 *    backfill lands up to 16 months of rows with `page_id = NULL` and THIS is
 *    the only code path that ever fills them in. A 90-day floor would leave
 *    everything older permanently unlinked and invisible to the nine reads
 *    that filter on `page_id`.
 *
 * `page_id IS NULL` in each statement (see the repositories) makes repeat runs
 * nearly free: after the first pass the windows still scan, but write nothing.
 * It is safe because a row's correct `page_id` never changes — `pages_unique`
 * is `(project_id, url)`, `pages` rows are never deleted, and ids are stable,
 * so there is no "needs re-linking" case for it to skip.
 *
 * Each table gets its own lower bound because the backfill levels that
 * populate them are independent; assuming they share a start date would skip
 * history for whichever one reaches further back.
 */
export async function linkDiscoveredPagesToGscRows(
  projectGscPropertyId: number,
  urlToPageId: ReadonlyMap<string, number>,
  today: string = new Date().toISOString().slice(0, 10),
): Promise<void> {
  if (urlToPageId.size === 0) return;

  await linkInWindows(
    await gscDailyPageRepo.earliestDateByPropertyId(projectGscPropertyId),
    today,
    (window) =>
      gscDailyPageRepo.linkPageIdBatch(
        projectGscPropertyId,
        urlToPageId,
        window,
      ),
  );

  await linkInWindows(
    await gscDailyQueryRepo.earliestPageDateByPropertyId(projectGscPropertyId),
    today,
    (window) =>
      gscDailyQueryRepo.linkPageIdBatch(
        projectGscPropertyId,
        urlToPageId,
        window,
      ),
  );

  await linkInWindows(
    await gscDailyPageRepo.earliestCountryDateByPropertyId(
      projectGscPropertyId,
    ),
    today,
    (window) =>
      gscDailyPageRepo.linkPageIdCountryBatch(
        projectGscPropertyId,
        urlToPageId,
        window,
      ),
  );
}
