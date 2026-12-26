import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import {
  getVisibilityFigures,
  visibilityChange,
} from "#server/services/serp/competitor-board";
import { serpDepthOfProject } from "#server/services/serp/depth";
import {
  getProjectSerpLatestDayBreakdown,
  getProjectSerpTrend,
  getProjectSerpTrendWithGaps,
  latestDayDeltas,
} from "#server/services/serp/trend";
import { getProjectPerformanceComparisonDateRange } from "#server/utils/project-performance-filters";
import {
  completeDayPair,
  isCompleteTrendDay,
} from "~~/shared/utils/complete-day";
import { daySpan } from "~~/shared/utils/day-span";
import { byLargestMovement, movedUp } from "~~/shared/utils/rank-movement";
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
  const trendWithGaps = getProjectSerpTrendWithGaps(
    projectId,
    domain,
    from,
    to,
  );
  const trendNow = trendWithGaps.then((found) => found.trend);
  const trendThen = getProjectSerpTrend(
    projectId,
    domain,
    before.startDate,
    before.endDate,
  );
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
    trendNow,
    trendThen,
    getProjectSerpLatestDayBreakdown(projectId, domain, from, to, {
      trend: trendNow,
    }),
    getProjectSerpLatestDayBreakdown(
      projectId,
      domain,
      before.startDate,
      before.endDate,
      { measuredOnly: true, trend: trendThen },
    ),
    getVisibilityFigures(projectId, rootUrl, from, to),
    getVisibilityFigures(projectId, rootUrl, before.startDate, before.endDate),
  ]);
  const active = tracked.filter((row) => row.active);
  const [positions, activeMeasured] = await Promise.all([
    loadPositions(context, active),
    newestMeasurement(context, active),
  ]);
  /* A project whose keywords are all paused has still been measured. */
  const updatedAt =
    activeMeasured ?? (await newestMeasurement(context, tracked));

  /* Only movements measured in the period the page names, with leaving and
     entering the list by the app's rule (RANKH-148). */
  const moved = positions.flatMap((row) =>
    row.movement === null ||
    row.lastMeasuredOn === null ||
    row.lastMeasuredOn < from
      ? []
      : [
          {
            movement: row.movement,
            mover: {
              keyword: row.keyword,
              position: row.position,
              change: row.change,
              crossed:
                row.movement.kind === "moved"
                  ? null
                  : { kind: row.movement.kind, depth: row.movement.depth },
              measuredOn: row.lastMeasuredOn,
            } satisfies ShareMover,
          },
        ],
  );
  /** The biggest movements in one direction: 1 up, -1 down. */
  const movers = (direction: 1 | -1) =>
    moved
      .filter((row) => movedUp(row.movement) === (direction === 1))
      .sort(
        (left, right) =>
          byLargestMovement(left.movement, right.movement) ||
          left.mover.keyword.localeCompare(right.mover.keyword),
      )
      .slice(0, MOVER_LIMIT)
      .map((row) => row.mover);
  const winners = movers(1);
  const losers = movers(-1);

  const now = buckets(current.rankBuckets);
  /* Not the sum of the buckets: a keyword with an unknown position is in none. */
  const tracking = new Set(active.map((row) => row.serpKeywordId)).size;
  /* Every figure of the page speaks for the same day: the newest complete
     one, compared with the newest complete one of the period before. */
  const { day: basis, before: basisBefore } = completeDayPair(
    trend,
    trendBefore,
    isCompleteTrendDay,
  );
  const [shares, sharesBefore] = await Promise.all([
    visibility.sharesOn(basis?.date ?? null),
    visibilityBefore.sharesOn(basisBefore?.date ?? null),
  ]);

  /* The board's `visibilityDelta`. */
  const own = shares.find((row) => row.own);
  const ownBefore = sharesBefore.find((row) => row.own);
  const visibilityDelta =
    own && own.visibility !== null && ownBefore?.visibility != null
      ? visibilityChange(own.visibility, ownBefore.visibility, ownBefore.ranked)
      : null;
  const deltas = latestDayDeltas(trend, trendBefore);
  /* Each metric's own reasons: the visibility is the board's figure. */
  const { gaps } = await trendWithGaps;
  const positionGaps = new Map(gaps.map((day) => [day.date, day.reasons]));
  const trendGaps = trend.flatMap(({ date }) => {
    const averagePosition = positionGaps.get(date) ?? [];
    const visibilityKnown = visibility.ownByDay.get(date) != null;
    const ownGaps = visibility.ownGaps.get(date) ?? [];
    const visibilityGaps = visibilityKnown
      ? []
      : ownGaps.length > 0
        ? ownGaps
        : averagePosition;
    return visibilityGaps.length > 0 || averagePosition.length > 0
      ? [{ date, visibility: visibilityGaps, averagePosition }]
      : [];
  });

  const measurementDepth = await serpDepthOfProject(projectId);
  /* A list that ended at 30 makes its missing keywords "not in the top 30". */
  const checkedDepth = Math.min(
    measurementDepth,
    ...[current, previous].flatMap((day) =>
      day.measuredOn && day.measuredDepth != null ? [day.measuredDepth] : [],
    ),
  );

  return {
    updatedAt,
    data: {
      measurementDepth,
      asOf: basis?.date ?? null,
      trend: trend.map((point) => ({
        date: point.date,
        /* Weighted by search volume, as the app's chart. */
        visibility: visibility.ownByDay.get(point.date) ?? null,
        averagePosition: point.avgPosition,
      })),
      /* Only with a day to explain: the payload of a gapless period stays. */
      ...(trendGaps.length > 0 ? { trendGaps } : {}),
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
        checkedDepth,
      },
      counts: {
        keywordCount: basis?.trackedCount ?? tracking,
        top3: basis?.top3 ?? null,
        top10: basis?.top10 ?? null,
      },
      winners,
      losers,
      winnersAsOf: daySpan(winners.map((row) => row.measuredOn)),
      losersAsOf: daySpan(losers.map((row) => row.measuredOn)),
      competitors: [
        ...shares.filter((row) => row.own),
        ...shares.filter((row) => !row.own).slice(0, COMPETITOR_LIMIT),
      ]
        .sort(
          (left, right) => (right.visibility ?? -1) - (left.visibility ?? -1),
        )
        .map((row) => ({
          domain: row.own ? domain : row.domain,
          isOwn: row.own,
          visibility: row.visibility,
        })),
    },
  };
}
