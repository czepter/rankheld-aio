/**
 * What the panels of Striking Distance show about a page beyond its search
 * numbers: the last audit, Lighthouse, Google's index state and the tracked
 * keywords that rank with it. Each part reads what its own screen reads.
 */
import * as pageRepo from "#server/repositories/page.repo";
import { getPageLighthouse } from "#server/services/cwv/lighthouse-detail";
import { ServiceError } from "#server/services/errors";
import { getPageGoogleIndex } from "#server/services/performance/google-index";
import { loadTrackedMarkets } from "#server/services/performance/serp-tracking";
import { projectDomain } from "#server/services/serp/constants";
import { requireProjectAccess } from "#server/services/projects/access";
import { getPageCheck } from "#server/services/website-check/page-detail";
import { LIGHTHOUSE_DEVICES } from "~~/shared/types/lighthouse";
import type { PageFacts } from "~~/shared/types/page-facts";

const same = (left: string, right: string) =>
  left.replace(/\/+$/, "").toLowerCase() ===
  right.replace(/\/+$/, "").toLowerCase();

export async function getPageFacts(
  userId: string,
  projectCuid: string,
  url: string,
): Promise<PageFacts> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );
  const rows = await pageRepo.listByProjectId(project.id);
  const page = rows.find((row) => same(row.url, url)) ?? null;

  const [onpage, lighthouse, googleIndex, tracked] = await Promise.all([
    getPageCheck(userId, projectCuid, page?.url ?? url).then(
      (check) => {
        const open = check.checks
          .filter((entry) => entry.state === "red" || entry.state === "yellow")
          .sort((a, b) => Number(b.state === "red") - Number(a.state === "red"))
          .map(({ checkId, state }) => ({ checkId, state }));
        return {
          startedAt: check.startedAt,
          title: check.title,
          metaDescription: check.metaDescription,
          h1:
            check.headings?.find((heading) => heading.level === 1)?.text ??
            null,
          checked: check.checks.length,
          open,
        };
      },
      (error: unknown) => {
        // The last audit did not check this page.
        if (error instanceof ServiceError && error.statusCode === 404)
          return null;
        throw error;
      },
    ),
    page
      ? Promise.all(
          LIGHTHOUSE_DEVICES.map((device) =>
            getPageLighthouse(userId, projectCuid, page.cuid, device),
          ),
        )
      : Promise.resolve([]),
    page ? getPageGoogleIndex(page) : Promise.resolve(null),
    loadTrackedMarkets({
      id: project.id,
      domain: projectDomain(project.rootUrl),
    }),
  ]);

  return {
    page: page && { cuid: page.cuid, url: page.url },
    onpage,
    lighthouse: lighthouse.flatMap((run) =>
      run.measured && run.scores && run.metrics && run.capturedAt
        ? [
            {
              device: run.device,
              capturedAt: run.capturedAt,
              performance: run.scores.performance,
              lcp: run.metrics.lcp,
              cls: run.metrics.cls,
              tbt: run.metrics.tbt,
              lcpRating: run.ratings.lcp ?? null,
              clsRating: run.ratings.cls ?? null,
            },
          ]
        : [],
    ),
    googleIndex: googleIndex && {
      checkedAt: googleIndex.checkedAt,
      indexed: googleIndex.indexed,
      coverageState: googleIndex.coverageState,
      lastCrawlTime: googleIndex.lastCrawlTime,
    },
    keywords: tracked.markets.flatMap((market) => {
      const device = market.desktop;
      if (!device?.rankingUrl || !same(device.rankingUrl, page?.url ?? url)) {
        return [];
      }
      return [
        {
          id: device.id,
          keyword: market.keyword,
          position: device.position,
          change: device.change,
        },
      ];
    }),
  };
}
