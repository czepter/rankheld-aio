import * as pageRepo from "#server/repositories/page-comparison-page.repo";
import * as comparisonRepo from "#server/repositories/page-comparison.repo";
import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import { loadCoverage } from "#server/services/serp/coverage";
import { normalizeDomain } from "#server/services/serp/competitors";
import { toItems } from "#server/services/serp/ranking-shapes";
import type { ComparisonPositionHistoryDto } from "~~/shared/types/page-comparison";
import type { SerpResultItem } from "~~/shared/types/serp-rankings";
import {
  isSameOrSubdomain,
  sameUrl,
} from "~~/shared/utils/page-comparison-url";

const DAY_MS = 24 * 60 * 60_000;
const WEEK_MS = 7 * DAY_MS;

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

function mondayOf(day: string): Date {
  const date = new Date(`${day}T00:00:00.000Z`);
  const sinceMonday = (date.getUTCDay() + 6) % 7;
  return new Date(date.getTime() - sinceMonday * DAY_MS);
}

function threeMonthsBefore(date: Date): Date {
  const start = new Date(date);
  start.setUTCMonth(start.getUTCMonth() - 3);
  return start;
}

/** The ranking URL when it is on the list, else the best result of the page's domain. */
export function rankOfPage(
  items: readonly SerpResultItem[],
  page: { url: string; domain: string },
): number | null {
  const exact = items.find((item) => sameUrl(item.url, page.url));
  if (exact) return exact.rank;
  const ranks = items
    .filter((item) =>
      isSameOrSubdomain(normalizeDomain(item.domain), page.domain),
    )
    .map((item) => item.rank);
  return ranks.length > 0 ? Math.min(...ranks) : null;
}

export async function getComparisonPositionHistory(
  actor: Actor,
  projectCuid: string,
  comparisonCuid: string,
): Promise<ComparisonPositionHistoryDto> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const comparison = await comparisonRepo.findByProjectAndCuid(
    project.id,
    comparisonCuid,
  );
  if (!comparison) throw new ServiceError(404, "Comparison not found");
  const tracked = await trackedKeywordRepo.findByProjectAndId(
    project.id,
    comparison.trackedKeywordId,
  );
  if (!tracked) throw new ServiceError(404, "Comparison not found");

  const pages = await pageRepo.listByComparison(comparison.id);
  const from = threeMonthsBefore(comparison.createdAt);
  const rows = await serpRankingRepo.listBySerpKeywordIdInRange(
    tracked.serpKeywordId,
    isoDay(from),
    isoDay(comparison.createdAt),
    project.id,
  );

  const { coverage } = await loadCoverage(
    project.id,
    [tracked.serpKeywordId],
    isoDay(from),
    isoDay(comparison.createdAt),
  );

  const firstWeek = mondayOf(isoDay(from)).getTime();
  const lastWeek = mondayOf(isoDay(comparison.createdAt)).getTime();
  const weeks: string[] = [];
  for (let at = firstWeek; at <= lastWeek; at += WEEK_MS) {
    weeks.push(isoDay(new Date(at)));
  }

  const series = pages.map((page) => ({
    slot: page.slot as 0 | 1 | 2,
    ranks: weeks.map(() => null as number | null),
  }));
  // Rows come in date order, so the last stored day of a week overwrites the earlier ones.
  for (const row of rows) {
    const index = weeks.indexOf(isoDay(mondayOf(row.date)));
    if (index < 0) continue;
    const items = toItems(row.items);
    pages.forEach((page, slot) => {
      const rank = rankOfPage(items, page);
      // Missing from a list that ended early: the week keeps what it knows.
      if (rank === null && !coverage(row).complete) return;
      series[slot]!.ranks[index] = rank;
    });
  }

  return { weeks, series };
}
