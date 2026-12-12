import * as sitemapEventRepo from "#server/repositories/sitemap-event.repo";
import { reduceLiveMembership } from "#server/repositories/sitemap-event.repo";

/**
 * First real writer for `sitemap_fetch_events` / `sitemap_url_membership_events`
 * (previously only test factories wrote to these tables — see
 * server/db/migrations/postgres/0007_sitemap_events.sql's own "not yet
 * implemented" comment). Called once per sitemap file successfully crawled
 * by server/workers/processors/page-discovery.ts, using `sitemapUrl` itself
 * as `sitemapId` (a free-text column, not an FK — matches the convention
 * already used by server/services/sitemaps/report.ts).
 *
 * Returns the counts and the entries it was given (URL and `<lastmod>`).
 *
 * Emits an "added" membership event every run for every URL currently seen
 * in this sitemap file (append-only, matching `sitemap_fetch_events`'
 * existing per-run-snapshot style), plus a "removed" event for any URL that
 * was live in the prior crawl of this same sitemap but is absent now.
 */
export type SitemapCrawlEntry = { url: string; lastmod: string | null };

export type SitemapCrawlSummary = {
  newUrls: number;
  removedUrls: number;
  entries: SitemapCrawlEntry[];
};

export async function recordSuccessfulSitemapCrawl(
  projectId: number,
  sitemapId: string,
  entries: SitemapCrawlEntry[],
): Promise<SitemapCrawlSummary> {
  const currentPageUrls = entries.map((entry) => entry.url);
  const priorRows =
    await sitemapEventRepo.findMembershipEventsByProjectAndSitemapIds(
      projectId,
      [sitemapId],
    );
  const priorLiveUrls = new Set(
    [...reduceLiveMembership(priorRows).values()].map((row) => row.pageUrl),
  );
  const currentUrlSet = new Set(currentPageUrls);
  const removedUrls = [...priorLiveUrls].filter(
    (url) => !currentUrlSet.has(url),
  );
  const newUrls = currentPageUrls.filter((url) => !priorLiveUrls.has(url));

  await sitemapEventRepo.insertFetchEvent({
    projectId,
    sitemapId,
    fetchStatus: "ok",
    urlCount: currentPageUrls.length,
    newUrls: newUrls.length,
    removedUrls: removedUrls.length,
  });

  await sitemapEventRepo.insertMembershipEvents([
    ...currentPageUrls.map((pageUrl) => ({
      projectId,
      sitemapId,
      pageUrl,
      event: "added" as const,
    })),
    ...removedUrls.map((pageUrl) => ({
      projectId,
      sitemapId,
      pageUrl,
      event: "removed" as const,
    })),
  ]);

  return { newUrls: newUrls.length, removedUrls: removedUrls.length, entries };
}

/**
 * Record a failed crawl attempt for a sitemap file. No membership events are
 * written — a fetch failure says nothing about whether the sitemap's URLs
 * still exist, so prior "added" state must not be touched.
 */
export async function recordFailedSitemapCrawl(
  projectId: number,
  sitemapId: string,
  errorMessage: string,
): Promise<void> {
  await sitemapEventRepo.insertFetchEvent({
    projectId,
    sitemapId,
    fetchStatus: "error",
    urlCount: null,
    newUrls: null,
    removedUrls: null,
    errorMessage,
  });
}
