import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import {
  getVisibilityFigures,
  visibilityChange,
} from "#server/services/serp/competitor-board";
import { measurementDepthOfProject } from "#server/services/serp/measurement-depth";
import {
  getProjectSerpLatestDayBreakdown,
  getProjectSerpTrend,
  latestDayDeltas,
} from "#server/services/serp/trend";
import { getProjectPerformanceComparisonDateRange } from "#server/utils/project-performance-filters";
import { loadPositions, newestMeasurement } from "./positions";

import type { SerpRankBuckets } from "~~/shared/types/serp-rankings";
import type { ShareMover, ShareOverviewData } from "~~/shared/types/share";
import type { ShareViewContext, ShareViewResult } from "./context";

const MOVER_LIMIT = 10;
/** The shared overview lists the own domain and this many competitors. */
const COMPETITOR_LIMIT = 4;

const buckets = (source: SerpRankBuckets): SerpRankBuckets => ({
  top1: source.top1,
  top2to3: source.top2to3,
  top4to10: source.top4to10,
  top11to20: source.top11to20,
  top21to50: source.top21to50,
  top51to100: source.top51to100,
  unranked: source.unranked,
});

export async function buildOverviewView(
  context: ShareViewContext,
): Promise<ShareViewResult<ShareOverviewData>> {
  const { projectId, domain, rootUrl, from, to } = context;
  const before = getProjectPerformanceComparisonDateRange({
    startDate: from,
    endDate: to,
    compare: "previous",
  });
  const [
    tracked,
    trend,
    trendBefore,
    current,
    previous,
    visibility,
    visibilityBefore,
  ] = await Promise.all([
    trackedKeywordRepo.listByProject(projectId),
    getProjectSerpTrend(projectId, domain, from, to),
    getProjectSerpTrend(projectId, domain, before.startDate, before.endDate),
    getProjectSerpLatestDayBreakdown(projectId, domain, from, to),
    getProjectSerpLatestDayBreakdown(
      projectId,
      domain,
      before.startDate,
      before.endDate,
      { measuredOnly: true },
    ),
    getVisibilityFigures(projectId, rootUrl, from, to),
    getVisibilityFigures(projectId, rootUrl, before.startDate, before.endDate, {
      lookbackDays: 0,
    }),
  ]);
  const active = tracked.filter((row) => row.active);
  const [positions, activeMeasured] = await Promise.all([
    loadPositions(context, active),
    newestMeasurement(context, active),
  ]);
  /* A project whose keywords are all paused has still been measured. */
  const updatedAt =
    activeMeasured ?? (await newestMeasurement(context, tracked));

  /* Only movements measured in the period the page names. */
  const moved = positions.flatMap((row): ShareMover[] =>
    row.change === null ||
    row.change === 0 ||
    row.lastMeasuredOn === null ||
    row.lastMeasuredOn < from
      ? []
      : [{ keyword: row.keyword, position: row.position, change: row.change }],
  );
  /** The biggest movements in one direction: 1 up, -1 down. */
  const movers = (direction: 1 | -1) =>
    moved
      .filter((row) => row.change * direction > 0)
      .sort(
        (left, right) =>
          (right.change - left.change) * direction ||
          left.keyword.localeCompare(right.keyword),
      )
      .slice(0, MOVER_LIMIT);

  const now = buckets(current.rankBuckets);
  /* Not the sum of the buckets: a keyword with an unknown position is in none. */
  const tracking = new Set(active.map((row) => row.serpKeywordId)).size;
  /* As the app's headline figures: a day with an unknown result is skipped,
     so a failed measurement does not look like a lost ranking. */
  const basis = trend.findLast(
    (point) =>
      point.rankingCount !== null &&
      point.top3 !== null &&
      point.top10 !== null,
  );

  /* The board's `visibilityDelta`. */
  const own = visibility.shares.find((row) => row.own);
  const ownBefore = visibilityBefore.shares.find((row) => row.own);
  const visibilityDelta =
    own?.known && ownBefore
      ? visibilityChange(own.visibility, ownBefore.visibility, ownBefore.ranked)
      : null;
  const deltas = latestDayDeltas(trend, trendBefore);

  return {
    updatedAt,
    data: {
      measurementDepth: await measurementDepthOfProject(projectId),
      trend: trend.map((point) => ({
        date: point.date,
        /* Weighted by search volume, as the app's chart. */
        visibility: visibility.ownByDay.get(point.date) ?? null,
        averagePosition: point.avgPosition,
      })),
      changes: {
        visibility: visibilityDelta,
        averagePosition: deltas.latestAvgPositionDelta,
        top3: deltas.top3Delta,
        top10: deltas.top10Delta,
      },
      distribution: {
        /* No measurement is not "every keyword outside the top 100". */
        current: current.measuredOn ? now : null,
        previous: previous.measuredOn ? buckets(previous.rankBuckets) : null,
      },
      counts: {
        keywordCount: basis?.trackedCount ?? tracking,
        rankingCount: basis?.rankingCount ?? null,
        top3: basis?.top3 ?? null,
        top10: basis?.top10 ?? null,
      },
      winners: movers(1),
      losers: movers(-1),
      competitors: [
        ...visibility.shares.filter((row) => row.own),
        ...visibility.shares
          .filter((row) => !row.own)
          .slice(0, COMPETITOR_LIMIT),
      ]
        .sort((left, right) => right.visibility - left.visibility)
        .map((row) => ({
          domain: row.own ? domain : row.domain,
          isOwn: row.own,
          visibility: row.visibility,
        })),
    },
  };
}
