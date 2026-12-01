import * as cwvRunRepo from "#server/repositories/cwv-run.repo";
import * as onpageDailyRepo from "#server/repositories/onpage-daily.repo";
import * as pageRepo from "#server/repositories/page.repo";
import * as projectRepo from "#server/repositories/project.repo";
import { loadSitemapCoverage } from "#server/services/pages/sitemap-coverage";
import {
  getClsStatus,
  getInpStatus,
  getLcpStatus,
} from "#server/services/cwv/report";
import type { CwvStatus } from "#server/services/cwv/report";
import {
  classifyProjectPageLifecycle,
  statusBucket,
} from "#server/utils/project-pages";
import type { OnpageDailyInsert } from "#server/repositories/onpage-daily.repo";

const worstCwvStatus = (
  statuses: Array<CwvStatus | null>,
): CwvStatus | null => {
  const present = statuses.filter(
    (status): status is CwvStatus => status !== null,
  );

  if (present.length === 0) return null;
  if (present.includes("poor")) return "poor";
  if (present.includes("needs-improvement")) return "needs-improvement";
  return "good";
};

/**
 * The state of one project's pages, as of right now, in the shape
 * `onpage_daily` stores.
 *
 * Pure snapshot of current state — it reads `pages`, the latest CWV run per
 * page and live sitemap membership, and never replays the event tables. That
 * is what keeps the cost proportional to the page count instead of to the
 * project's whole crawl history.
 */
export async function buildOnpageDailySnapshot(
  projectId: number,
  validForDate: string,
): Promise<OnpageDailyInsert> {
  const pageRows = await pageRepo.listByProjectId(projectId);
  const { liveSitemapUrls, stateOf } = await loadSitemapCoverage(
    projectId,
    pageRows,
  );

  const cwvRuns =
    await cwvRunRepo.listByProjectIdOrderedByCapturedAtDesc(projectId);
  const latestRunByPageId = new Map<number, (typeof cwvRuns)[number]>();
  for (const run of cwvRuns) {
    if (!latestRunByPageId.has(run.pageId))
      latestRunByPageId.set(run.pageId, run);
  }

  const snapshot: OnpageDailyInsert = {
    projectId,
    validForDate,
    pagesLive: 0,
    pagesPending: 0,
    pagesUnreachable: 0,
    http2xx: 0,
    http3xx: 0,
    http4xx: 0,
    http5xx: 0,
    httpUnknown: 0,
    cwvGood: 0,
    cwvTotal: 0,
    sitemapCovered: 0,
    sitemapMissing: 0,
    sitemapOrphaned: 0,
  };

  for (const page of pageRows) {
    const inSitemap = liveSitemapUrls.has(page.url);
    const bucket = statusBucket(page.statusCode);
    const lifecycle = classifyProjectPageLifecycle(page.statusCode, inSitemap);

    if (lifecycle === "existing") snapshot.pagesLive! += 1;
    else if (lifecycle === "pending") snapshot.pagesPending! += 1;
    // A redirect answers, so it is not unreachable; it is still counted in
    // `http3xx`. Snapshot rows written before this change counted redirects
    // as unreachable, and are not rewritten.
    else if (lifecycle === "virtual") snapshot.pagesUnreachable! += 1;

    if (bucket === "2xx") snapshot.http2xx! += 1;
    else if (bucket === "3xx") snapshot.http3xx! += 1;
    else if (bucket === "4xx") snapshot.http4xx! += 1;
    else if (bucket === "5xx") snapshot.http5xx! += 1;
    else snapshot.httpUnknown! += 1;

    // A redirect is rightly absent from a sitemap, and its target is counted
    // as a page of its own, so it is neither covered nor missing.
    const sitemapState = stateOf(page);

    if (inSitemap) {
      snapshot.sitemapCovered! += 1;
      // Listed in a live sitemap but not answering 2xx — the sitemap points at
      // something the crawler cannot fetch.
      if (bucket !== "2xx") snapshot.sitemapOrphaned! += 1;
    } else if (sitemapState === "missing") {
      snapshot.sitemapMissing! += 1;
    }

    const run = latestRunByPageId.get(page.id);
    if (!run) continue;

    const status = worstCwvStatus([
      run.lcp != null ? getLcpStatus(run.lcp) : null,
      run.inp != null ? getInpStatus(run.inp) : null,
      run.cls != null ? getClsStatus(run.cls) : null,
    ]);

    // Only pages with an actual measurement enter the denominator, so the
    // read-time share can never claim coverage the project does not have.
    if (status === null) continue;
    snapshot.cwvTotal! += 1;
    if (status === "good") snapshot.cwvGood! += 1;
  }

  return snapshot;
}

/**
 * Writes today's rollup row for every project.
 *
 * Runs as its own scheduled job rather than off the back of a crawl:
 * `page-status-check` is one BullMQ job PER PAGE with no batch-completion
 * hook, so there is no "end of crawl" moment to hang this on — and triggering
 * on the last-indexed job would race with its concurrent siblings and fire
 * again on every retry.
 *
 * Known and accepted: a crawl that finishes after this job has run lands in
 * the next day's row. That is a scheduling question (run the cron after the
 * crawl window), not a reason to build cross-job coordination.
 */
export async function runOnpageRollup(validForDate: string): Promise<number> {
  const projects = await projectRepo.findAllForSystemFanout();
  let written = 0;

  for (const project of projects) {
    const snapshot = await buildOnpageDailySnapshot(project.id, validForDate);
    await onpageDailyRepo.upsertDay(snapshot);
    written += 1;
  }

  return written;
}
