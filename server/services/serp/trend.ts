import * as serpKeywordFrequencyChangeRepo from "#server/repositories/serp-keyword-frequency-change.repo";
import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as serpMeasurementRepo from "#server/repositories/serp-measurement.repo";
import * as serpOwnPositionRepo from "#server/repositories/serp-own-position.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { subtractDaysIso } from "#server/utils/date-window";
import { getProjectPerformanceComparisonDateRange } from "#server/utils/project-performance-filters";
import type {
  RankingsSummary,
  SerpFeatureFlag,
  SerpGapDay,
  SerpLatestDayBreakdown,
  SerpRankBuckets,
  SerpTrendPoint,
  SerpTrendResponse,
  TrackedKeywordDto,
} from "~~/shared/types/serp-rankings";
import {
  completeDayPair,
  isCompleteTrendDay,
  lastCompleteDay,
} from "~~/shared/utils/complete-day";
import { daySpan } from "~~/shared/utils/day-span";
import { keywordMovement, movedUp } from "~~/shared/utils/rank-movement";
import { avgPosition } from "~~/shared/utils/serp-position";
import { isValidObservation } from "~~/shared/utils/serp-measurement";
import { coverageStatus, isPositionKnown } from "~~/shared/utils/serp-coverage";
import {
  carryForwardRankings,
  SERP_CARRY_LOOKBACK_DAYS,
} from "./carry-forward";
import { coverageOf, loadCoverage, type CoverageMeasurement } from "./coverage";
import {
  summarizeGapReasons,
  unknownCause,
  type UnknownCause,
} from "./gap-reasons";
import { serpDepthOfProject } from "./depth";
import {
  completeOwnPositions,
  ownPositionDomain,
  type OwnPositionValue,
} from "./own-positions";
import {
  meanVisibilityWeight,
  unweightedVisibilityScore,
  visibilityScore,
  visibilityScoreFromWeights,
} from "./ranking-shapes";

const emptyRankBuckets = (): SerpRankBuckets => ({
  top1: 0,
  top2to3: 0,
  top4to10: 0,
  top11to20: 0,
  top21to50: 0,
  top51to100: 0,
  unranked: 0,
});

/** Bucket boundaries are inclusive upper bounds; anything past 100 counts as unranked. */
function bucketForRank(rank: number): keyof SerpRankBuckets {
  if (rank <= 1) return "top1";
  if (rank <= 3) return "top2to3";
  if (rank <= 10) return "top4to10";
  if (rank <= 20) return "top11to20";
  if (rank <= 50) return "top21to50";
  if (rank <= 100) return "top51to100";
  return "unranked";
}

/**
 * Rank distribution and SERP-feature counts as of the newest complete day in
 * `[startDate, endDate]`; no day and no counts without one (RANKH-138).
 *
 * Deliberately latest-day, not window-aggregated: "how many keywords sit in
 * the top 3" is a question about now, and averaging it over 28 days would
 * produce a number matching no day that ever happened. The response carries
 * `measuredOn` so the UI can say which day it is showing.
 *
 * Every active tracked keyword is counted, unless the day lies before the
 * newest measured one: then only those measured on it, as the others may not
 * have been tracked yet. A less frequently measured one brings its last result (see ./carry-forward); one without any lands in
 * `unranked` rather than silently shrinking the total. One whose list ended
 * early without the page is in no bucket: it is unknown, not unranked
 * (RANKH-115). With `measuredOnly`
 * such a keyword is left out: for a period in the past, where it may not have
 * been tracked at all.
 */
export async function getProjectSerpLatestDayBreakdown(
  projectId: number,
  domain: string,
  startDate: string,
  endDate: string,
  {
    measuredOnly = false,
    trend: known,
    serpKeywordIds: knownKeywordIds,
    measurementDepth: knownMeasurementDepth,
    measurements: knownMeasurements,
    units: knownUnits,
  }: {
    measuredOnly?: boolean;
    /** The same window's daily trend, where the caller builds it anyway. */
    trend?: SerpTrendPoint[] | Promise<SerpTrendPoint[]>;
    /** Active tracked keyword ids, where the caller loaded them anyway. */
    serpKeywordIds?: number[];
    /** Project measurement depth, where the caller loaded it anyway. */
    measurementDepth?: number;
    /** Carried measurements for the same window, where the caller loaded them anyway. */
    measurements?: readonly CoverageMeasurement[];
    /** Technical units for `serpKeywordIds`, where the caller loaded them anyway. */
    units?: readonly { id: number; fetchFrequency: string }[];
  } = {},
): Promise<SerpLatestDayBreakdown> {
  const serpKeywordIds = knownKeywordIds ?? [
    ...new Set(
      (
        await trackedKeywordRepo.listActiveSerpKeywordIdsByProject(projectId)
      ).map((t) => t.serpKeywordId),
    ),
  ];

  const trend =
    serpKeywordIds.length === 0
      ? []
      : await (known ??
          getProjectSerpTrend(projectId, domain, startDate, endDate));
  const day = lastCompleteDay(trend, isCompleteTrendDay);
  if (!day) {
    return {
      measuredOn: null,
      rankBuckets: emptyRankBuckets(),
      featureCounts: {},
    };
  }

  const latest = await serpOwnPositionRepo.listLatestDay(
    serpKeywordIds,
    ownPositionDomain(domain),
    day.date,
    day.date,
    projectId,
  );
  const { measuredOn } = latest;
  const rows = await completeOwnPositions(latest.rows, domain, projectId);
  const carried = measuredOn
    ? await carriedRows(serpKeywordIds, rows, measuredOn, projectId, domain, {
        units: knownUnits,
        measurementDepth: knownMeasurementDepth,
      })
    : { rows: [], unknown: [] };
  const unknownUnits = new Set(carried.unknown);
  if (measuredOn) {
    const coverage =
      knownMeasurements !== undefined && knownMeasurementDepth !== undefined
        ? coverageOf(knownMeasurements, knownMeasurementDepth)
        : (
            await loadCoverage(
              projectId,
              serpKeywordIds,
              measuredOn,
              measuredOn,
            )
          ).coverage;
    for (const row of rows) {
      if (!isPositionKnown(row.own.rank, coverage(row))) {
        unknownUnits.add(row.serpKeywordId);
      }
    }
  }
  const counted = [...rows, ...carried.rows];

  return {
    measuredOn,
    measuredDepth: day.measuredDepth,
    ...summarizeLatestDayRankings({
      rows: counted,
      serpKeywordIds:
        measuredOnly || day !== trend.at(-1)
          ? counted.map((row) => row.serpKeywordId)
          : serpKeywordIds,
      unknownUnits,
    }),
  };
}

const NOT_RANKING: OwnPositionValue = {
  rank: null,
  url: null,
  title: null,
  duplicateUrls: [],
};

/**
 * Last results of the units that were not due on `day`, and the units whose
 * newest measurement leaves the position unknown.
 */
async function carriedRows(
  serpKeywordIds: readonly number[],
  measured: readonly { serpKeywordId: number }[],
  day: string,
  projectId: number,
  domain: string,
  preloaded?: {
    units?: readonly { id: number; fetchFrequency: string }[];
    measurementDepth?: number;
  },
) {
  const have = new Set(measured.map((row) => row.serpKeywordId));
  const missing = serpKeywordIds.filter((id) => !have.has(id));
  if (missing.length === 0) return { rows: [], unknown: [] };

  const missingSet = new Set(missing);
  const from = subtractDaysIso(day, SERP_CARRY_LOOKBACK_DAYS);
  const [rows, measurements, units, frequencyChanges, depth] =
    await Promise.all([
      serpOwnPositionRepo
        .listRangeWithFeatures(
          missing,
          ownPositionDomain(domain),
          from,
          day,
          projectId,
        )
        .then((found) => completeOwnPositions(found, domain, projectId)),
      serpMeasurementRepo.listByUnitsInRange(missing, from, day, projectId),
      preloaded?.units !== undefined
        ? preloaded.units.filter((u) => missingSet.has(u.id))
        : serpKeywordRepo.findByIds(missing),
      serpKeywordFrequencyChangeRepo.listSince(missing, day),
      preloaded?.measurementDepth !== undefined
        ? preloaded.measurementDepth
        : serpDepthOfProject(projectId),
    ]);
  // `day` itself has no row for these units, so it has to be named as a day.
  const marker = {
    serpKeywordId: 0,
    date: day,
    own: NOT_RANKING,
    features: [] as string[],
    resultCount: 0,
    seResultsCount: null,
  };
  const filled = carryForwardRankings({
    rows: [...rows, marker],
    measurements,
    units,
    frequencyChanges,
    startDate: day,
    endDate: day,
  });
  const carried = filled.rows.filter((row) => row.serpKeywordId !== 0);
  const coverage = coverageOf(filled.measurements, depth);

  const carriedUnits = new Set(carried.map((row) => row.serpKeywordId));
  // Unknown: the deciding measurement has no row (failed) or its list ended
  // early without the page.
  const unknown = new Set(
    [
      ...filled.measurements.filter((m) => !carriedUnits.has(m.serpKeywordId)),
      ...carried.filter((row) => !isPositionKnown(row.own.rank, coverage(row))),
    ].map((entry) => entry.serpKeywordId),
  );
  // Past its carry days an unknown newest result still is no "not ranking".
  // Oldest first, so the newest result of each unit stays.
  const newest = new Map(rows.map((row) => [row.serpKeywordId, row]));
  const newestCoverage = coverageOf(measurements, depth);
  for (const row of newest.values()) {
    if (
      !carriedUnits.has(row.serpKeywordId) &&
      !isPositionKnown(row.own.rank, newestCoverage(row))
    ) {
      unknown.add(row.serpKeywordId);
    }
  }
  return { rows: carried, unknown: [...unknown] };
}

/**
 * Pure half of getProjectSerpLatestDayBreakdown — the bucketing and feature
 * tally, with the repo call lifted out so it can be tested directly.
 *
 * `serpKeywordIds` is every ACTIVE tracked unit, not just the measured ones:
 * the buckets must always add up to the tracked total, so a keyword with no
 * row on that day is counted as unranked instead of vanishing.
 */
export function summarizeLatestDayRankings({
  rows,
  serpKeywordIds,
  unknownUnits = new Set(),
}: {
  rows: readonly {
    serpKeywordId: number;
    own: Pick<OwnPositionValue, "rank">;
    features: string[];
  }[];
  serpKeywordIds: readonly number[];
  unknownUnits?: ReadonlySet<number>;
}): Omit<SerpLatestDayBreakdown, "measuredOn"> {
  const rankBuckets = emptyRankBuckets();
  const featureCounts: Partial<Record<SerpFeatureFlag, number>> = {};
  const measuredKeywordIds = new Set<number>();

  for (const row of rows) {
    measuredKeywordIds.add(row.serpKeywordId);

    const { rank } = row.own;
    if (rank !== null || !unknownUnits.has(row.serpKeywordId)) {
      rankBuckets[rank !== null ? bucketForRank(rank) : "unranked"] += 1;
    }

    // `features` is a text[] column; a keyword counts once per feature it
    // shows, even if the provider repeats the flag.
    for (const feature of new Set(row.features ?? [])) {
      const key = feature as SerpFeatureFlag;
      featureCounts[key] = (featureCounts[key] ?? 0) + 1;
    }
  }

  rankBuckets.unranked += serpKeywordIds.filter(
    (id) => !measuredKeywordIds.has(id) && !unknownUnits.has(id),
  ).length;

  return { rankBuckets, featureCounts };
}

/**
 * Project-wide SERP trend for the rankings chart: one point per day that has
 * at least one measurement, aggregating own-domain rank across all active
 * tracked keywords. A weekly or monthly keyword counts with its last result in
 * between (see ./carry-forward). Purely SERP-sourced (serp_rankings) — no GSC
 * data.
 *
 * Takes an explicit `[startDate, endDate]` window — same date-range contract
 * as GSC's performance filters (app/utils/project-performance-filters.ts +
 * server/utils/project-performance-filters.ts), not a bare day-count. SERP
 * pages reuse that exact filter mechanism (AppPrototypeDateRangeFilter,
 * `compare: previous|year`) rather than a second, SERP-only picker — a
 * snapshot-per-day metric and a summed-per-day metric differ only in which
 * reducer runs inside the window, not in how the window itself is chosen.
 */
export async function getProjectSerpTrend(
  projectId: number,
  domain: string,
  startDate: string,
  endDate: string,
): Promise<SerpTrendPoint[]> {
  return (
    await getProjectSerpTrendWithGaps(projectId, domain, startDate, endDate)
  ).trend;
}

/** getProjectSerpTrend with the reasons of its days without figures. */
export async function getProjectSerpTrendWithGaps(
  projectId: number,
  domain: string,
  startDate: string,
  endDate: string,
): Promise<{ trend: SerpTrendPoint[]; gaps: SerpGapDay[] }> {
  const positions = await loadCarriedPositions(
    projectId,
    domain,
    startDate,
    endDate,
  );
  return positions
    ? buildSerpTrendWithGaps(positions)
    : { trend: [], gaps: [] };
}

type PreloadedCarriedPositions = {
  serpKeywordIds?: number[];
  units?:
    | readonly { id: number; fetchFrequency: string }[]
    | Promise<readonly { id: number; fetchFrequency: string }[]>;
  measurementDepth?: number | Promise<number>;
};

/**
 * The own positions and measurements the daily trend is drawn from, with the
 * carried days filled in; null without an active keyword.
 */
export async function loadCarriedPositions(
  projectId: number,
  domain: string,
  startDate: string,
  endDate: string,
  preloaded?: PreloadedCarriedPositions,
) {
  const serpKeywordIds = preloaded?.serpKeywordIds ?? [
    ...new Set(
      (
        await trackedKeywordRepo.listActiveSerpKeywordIdsByProject(projectId)
      ).map((t) => t.serpKeywordId),
    ),
  ];
  if (serpKeywordIds.length === 0) return null;

  const from = subtractDaysIso(startDate, SERP_CARRY_LOOKBACK_DAYS);
  const [rows, measurements, units, frequencyChanges, measurementDepth] =
    await Promise.all([
      serpOwnPositionRepo
        .listRange(
          serpKeywordIds,
          ownPositionDomain(domain),
          from,
          endDate,
          projectId,
        )
        .then((found) => completeOwnPositions(found, domain, projectId)),
      serpMeasurementRepo.listByUnitsInRange(
        serpKeywordIds,
        from,
        endDate,
        projectId,
      ),
      preloaded?.units !== undefined
        ? preloaded.units
        : serpKeywordRepo.findByIds(serpKeywordIds),
      serpKeywordFrequencyChangeRepo.listSince(serpKeywordIds, startDate),
      preloaded?.measurementDepth !== undefined
        ? preloaded.measurementDepth
        : serpDepthOfProject(projectId),
    ]);

  return {
    serpKeywordIds,
    ...carryForwardRankings({
      // A carried copy keeps the day its result was measured on.
      rows: rows.map((row) => ({ ...row, measuredOn: row.date })),
      measurements: measurements.map((m) => ({ ...m, measuredOn: m.date })),
      units,
      frequencyChanges,
      startDate,
      endDate,
    }),
    measurementDepth,
  };
}

type TrendMeasurement = {
  serpKeywordId: number;
  date: string;
  status: string;
  depthRequested?: number | null;
  depthFetched: number | null;
  failedPages?: readonly number[] | null;
  providerTaskId?: string | null;
  measuredOn?: string;
};

type TrendInput = {
  rows: readonly {
    serpKeywordId: number;
    date: string;
    resultCount?: number | null;
    seResultsCount: number | null;
    own: Pick<OwnPositionValue, "rank" | "url">;
    measuredOn?: string;
  }[];
  measurements: readonly TrendMeasurement[];
  measurementDepth: number;
};

export function buildSerpTrend(input: TrendInput): SerpTrendPoint[] {
  return buildSerpTrendWithGaps(input).trend;
}

/**
 * Pure half of getProjectSerpTrend: per day, one observation per unit.
 *
 * Each unit's day is classified by its measurement row (no row = measured
 * before diagnostics existed = `unknown_legacy`, still drawn) and by how far
 * its list reached (`listCoverage`):
 *   - valid: a complete list (also one that ended without a hole at Platz 30
 *     or later, RANKH-169), a shorter one WITH a hit, or legacy — feeds every
 *     metric;
 *   - unknown: a shorter list without a hit, failed, empty — the own position
 *     is not known, so it must not read as "not ranking".
 * A day with any unknown unit gets `null` for every figure. A number
 * summed over fewer keywords would draw a phantom drop; null draws a gap and
 * keeps the day out of every trend computed from this series. `gaps` names
 * the reasons of each such day, taken where its unknown units are counted
 * (RANKH-160).
 */
export function buildSerpTrendWithGaps({
  rows,
  measurements,
  measurementDepth,
}: TrendInput): { trend: SerpTrendPoint[]; gaps: SerpGapDay[] } {
  const coverage = coverageOf(measurements, measurementDepth);
  const measurementByKey = new Map(
    measurements.map((m) => [`${m.serpKeywordId}|${m.date}`, m]),
  );

  type Bucket = {
    units: number;
    measured: number;
    unknown: number;
    incomplete: number;
    causes: UnknownCause[];
    depths: number[];
    ranks: (number | null)[];
    pagesTop3: Set<string>;
    pagesTop10: Set<string>;
  };
  const byDate = new Map<string, Bucket>();
  const bucketFor = (date: string): Bucket => {
    const existing = byDate.get(date);
    if (existing) return existing;
    const created: Bucket = {
      units: 0,
      measured: 0,
      unknown: 0,
      incomplete: 0,
      causes: [],
      depths: [],
      ranks: [],
      pagesTop3: new Set(),
      pagesTop10: new Set(),
    };
    byDate.set(date, created);
    return created;
  };

  const seen = new Set<string>();
  for (const row of rows) {
    const key = `${row.serpKeywordId}|${row.date}`;
    seen.add(key);
    const bucket = bucketFor(row.date);
    bucket.units += 1;

    const measurement = measurementByKey.get(key);
    const covered = coverage(row);
    const status = coverageStatus(covered);
    const rank = row.own.rank;
    const url = row.own.url;

    if (status !== "ok") bucket.incomplete += 1;
    if (!isValidObservation(status, rank !== null)) {
      bucket.unknown += 1;
      bucket.causes.push(
        unknownCause({
          date: row.date,
          measurement,
          row: {
            measuredOn: row.measuredOn,
            checkedDepth: covered.checkedDepth,
          },
        }),
      );
      continue;
    }

    bucket.measured += 1;
    // A short list's stored depth may overstate it (rows before RANKH-115),
    // also when it counts as measured (RANKH-169): then its checked depth.
    const depth = covered.fullDepth
      ? measurement?.depthFetched
      : covered.checkedDepth;
    if (depth != null) bucket.depths.push(depth);
    bucket.ranks.push(rank);
    if (rank !== null && url !== null) {
      if (rank <= 10) bucket.pagesTop10.add(url);
      if (rank <= 3) bucket.pagesTop3.add(url);
    }
  }

  // Outcomes without a stored SERP (failed / empty / never arrived): the day
  // exists, with nothing known about that unit.
  for (const measurement of measurements) {
    if (seen.has(`${measurement.serpKeywordId}|${measurement.date}`)) continue;
    const bucket = bucketFor(measurement.date);
    bucket.units += 1;
    bucket.incomplete += 1;
    bucket.unknown += 1;
    bucket.causes.push(
      unknownCause({ date: measurement.date, measurement, row: null }),
    );
  }

  const days = [...byDate.entries()].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  const gaps = days.flatMap(([date, bucket]) =>
    bucket.unknown > 0
      ? [{ date, reasons: summarizeGapReasons(bucket.causes) }]
      : [],
  );
  const trend = days.map(([date, bucket]) => {
    const rankedOnly = bucket.ranks.filter((r): r is number => r !== null);
    const gap = bucket.unknown > 0;
    return {
      date,
      trackedCount: bucket.measured,
      rankingCount: gap ? null : rankedOnly.length,
      avgPosition: gap ? null : avgPosition(rankedOnly).value,
      top1: gap ? null : rankedOnly.filter((r) => r <= 1).length,
      top3: gap ? null : rankedOnly.filter((r) => r <= 3).length,
      top10: gap ? null : rankedOnly.filter((r) => r <= 10).length,
      pagesTop3: gap ? null : bucket.pagesTop3.size,
      pagesTop10: gap ? null : bucket.pagesTop10.size,
      // Daily trend has no per-row keyword attribution to weight by volume
      // (see unweightedVisibilityScore's doc comment) — the headline KPI
      // in summarizeRankings below is the volume-weighted one.
      visibilityScore: gap ? null : unweightedVisibilityScore(bucket.ranks),
      unitCount: bucket.units,
      incompleteCount: bucket.incomplete,
      unknownCount: bucket.unknown,
      measuredDepth:
        bucket.depths.length > 0 ? Math.min(...bucket.depths) : null,
    };
  });
  return { trend, gaps };
}

/**
 * The changes between the newest complete days of two windows: those of the
 * overview's figures, which each show that day. Null without one in either.
 */
export function latestDayDeltas(
  current: readonly SerpTrendPoint[],
  previous: readonly SerpTrendPoint[],
) {
  const { day, before } = completeDayPair(
    current,
    previous,
    isCompleteTrendDay,
  );
  const delta = (
    metric:
      | "rankingCount"
      | "visibilityScore"
      | "avgPosition"
      | "top1"
      | "top3"
      | "top10"
      | "pagesTop10",
  ) => {
    const now = day?.[metric] ?? null;
    const then = before?.[metric] ?? null;
    return now !== null && then !== null
      ? Math.round((now - then) * 10) / 10
      : null;
  };
  return {
    rankingCountDelta: delta("rankingCount"),
    latestVisibilityDelta: delta("visibilityScore"),
    latestAvgPositionDelta: delta("avgPosition"),
    top1Delta: delta("top1"),
    top3Delta: delta("top3"),
    top10Delta: delta("top10"),
    pagesTop10Delta: delta("pagesTop10"),
  };
}

/** Relocated from server/utils/serp-keywords.ts; avgPosition/visibilityScore now route through the shared, volume-aware helpers (see ranking-shapes.ts). */
export function summarizeRankings(
  keywords: readonly TrackedKeywordDto[],
): RankingsSummary {
  let top3 = 0;
  let top10 = 0;
  let improved = 0;
  let declined = 0;
  const movedDays: (string | null)[] = [];
  const pagesTop3 = new Set<string>();
  const pagesTop10 = new Set<string>();

  for (const k of keywords) {
    if (typeof k.position === "number") {
      if (k.position <= 3) top3++;
      if (k.position <= 10) top10++;
      if (k.rankingUrl) {
        if (k.position <= 3) pagesTop3.add(k.rankingUrl);
        if (k.position <= 10) pagesTop10.add(k.rankingUrl);
      }
    }
    /* Leaving or entering a complete list counts too (RANKH-148), and only
       what the winners and losers may list, so the count matches them. */
    const movement = keywordMovement(k);
    if (movement) {
      if (movedUp(movement)) improved++;
      else declined++;
      movedDays.push(k.measuredOn);
    }
  }

  const position = avgPosition(keywords.map((k) => k.position));
  // An unknown position is not "invisible": leave the keyword out of the score.
  const visibility = visibilityScore(
    keywords
      .filter((k) => !k.positionUnknown)
      .map((k) => ({ rank: k.position, volume: k.searchVolume })),
  );

  return {
    trackedCount: keywords.length,
    rankingCount: position.rankedCount,
    avgPosition: position.value,
    top3,
    top10,
    improved,
    declined,
    movedOn: daySpan(movedDays),
    pagesTop3: pagesTop3.size,
    pagesTop10: pagesTop10.size,
    visibilityScore: visibility.score,
    visibilityWeighted: visibility.weighted,
    visibilityKeywordsWithVolume: visibility.keywordsWithVolume,
  };
}

export type SerpWindowSummary = {
  trackedCount: number;
  rankedCount: number;
  avgPosition: number | null;
  /** Null when the window holds no complete day. */
  visibilityScore: number | null;
  visibilityWeighted: boolean;
  visibilityKeywordsWithVolume: number;
  /** population stddev of the window's daily avgPosition series; null with fewer than 2 measured days. */
  volatility: number | null;
};

const EMPTY_WINDOW_SUMMARY: SerpWindowSummary = {
  trackedCount: 0,
  rankedCount: 0,
  avgPosition: null,
  visibilityScore: null,
  visibilityWeighted: false,
  visibilityKeywordsWithVolume: 0,
  volatility: null,
};

function populationStdDev(values: readonly number[]): number | null {
  if (values.length < 2) return null;
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  const variance =
    values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length;
  return Math.round(Math.sqrt(variance) * 10) / 10;
}

type WindowKeywordUnit = {
  id: number;
  normalizedKeyword: string;
  locationCode: number;
  languageCode: string;
};

type WindowVolumeRow = {
  normalizedKeyword: string;
  locationCode: number;
  languageCode: string;
  searchVolume: number | null;
};

/**
 * Pure half of getProjectSerpWindowSummary: aggregates window-level KPIs from
 * already-loaded carried positions, keyword units, and search-volume rows.
 */
export function summarizeSerpWindowFromPositions({
  positions,
  keywordRows,
  volumeRows,
  trend,
}: {
  positions: (TrendInput & { serpKeywordIds: readonly number[] }) | null;
  keywordRows: readonly WindowKeywordUnit[];
  volumeRows: readonly WindowVolumeRow[];
  /** Precomputed daily trend for `positions`, when the caller already built it. */
  trend?: readonly SerpTrendPoint[];
}): SerpWindowSummary {
  if (!positions) return EMPTY_WINDOW_SUMMARY;
  const { serpKeywordIds, measurements, measurementDepth } = positions;
  const coverage = coverageOf(measurements, measurementDepth);
  const trendPoints = trend ?? buildSerpTrend(positions);
  const complete = new Set(
    trendPoints.filter(isCompleteTrendDay).map((point) => point.date),
  );
  const rows = positions.rows.filter((row) => complete.has(row.date));

  const ranksByKeyword = new Map<number, number[]>();
  // Every valid observation incl. "not ranking", so the window visibility is
  // the mean of the same per-day weights the trend line draws.
  const observedByKeyword = new Map<number, (number | null)[]>();
  const dailyRanks = new Map<string, (number | null)[]>();
  for (const row of rows) {
    const rank = row.own.rank;
    if (rank !== null) {
      const list = ranksByKeyword.get(row.serpKeywordId) ?? [];
      list.push(rank);
      ranksByKeyword.set(row.serpKeywordId, list);
    }
    if (isValidObservation(coverageStatus(coverage(row)), rank !== null)) {
      const observed = observedByKeyword.get(row.serpKeywordId) ?? [];
      observed.push(rank);
      observedByKeyword.set(row.serpKeywordId, observed);
    }
    const dayList = dailyRanks.get(row.date) ?? [];
    dayList.push(rank);
    dailyRanks.set(row.date, dayList);
  }

  const volumeByKey = new Map(
    volumeRows.map((v) => [
      `${v.normalizedKeyword}:${v.locationCode}:${v.languageCode}`,
      v,
    ]),
  );

  // Measured, but not on a complete day with a known position: it says nothing
  // about visibility.
  const measuredUnits = new Set(positions.rows.map((row) => row.serpKeywordId));
  const unknownUnits = new Set(
    [...measuredUnits].filter((id) => !observedByKeyword.has(id)),
  );

  const perKeyword = keywordRows.map((unit) => {
    const volume =
      volumeByKey.get(
        `${unit.normalizedKeyword}:${unit.locationCode}:${unit.languageCode}`,
      )?.searchVolume ?? null;
    return {
      unknown: unknownUnits.has(unit.id),
      rank: avgPosition(ranksByKeyword.get(unit.id) ?? []).value,
      weight: meanVisibilityWeight(observedByKeyword.get(unit.id) ?? []),
      volume,
    };
  });

  const position = avgPosition(perKeyword.map((k) => k.rank));
  const visibility = visibilityScoreFromWeights(
    perKeyword.filter((k) => !k.unknown),
  );

  const dailyAvgPositions = [...dailyRanks.values()]
    .map(
      (ranks) =>
        avgPosition(ranks.filter((r): r is number => r !== null)).value,
    )
    .filter((v): v is number => v !== null);

  return {
    trackedCount: serpKeywordIds.length,
    rankedCount: position.rankedCount,
    avgPosition: position.value,
    visibilityScore: complete.size > 0 ? visibility.score : null,
    visibilityWeighted: visibility.weighted,
    visibilityKeywordsWithVolume: visibility.keywordsWithVolume,
    volatility: populationStdDev(dailyAvgPositions),
  };
}

/**
 * One project's SERP performance aggregated over the complete days of a single
 * [startDate, endDate] window — the building block for both the window-scoped KPI
 * (avgPosition/visibility "for the selected period") and the compare delta
 * (this function called twice, current + comparison window, see
 * getProjectSerpComparison). Visibility is the same volume-weighted CTR
 * formula as summarizeRankings, fed each keyword's mean daily CTR weight in
 * the window (see meanVisibilityWeight) — never the weight of its average
 * rank, which read 0.0% while the daily line sat visibly above zero.
 */
export async function getProjectSerpWindowSummary(
  projectId: number,
  domain: string,
  startDate: string,
  endDate: string,
): Promise<SerpWindowSummary> {
  const positions = await loadCarriedPositions(
    projectId,
    domain,
    startDate,
    endDate,
  );
  if (!positions) return EMPTY_WINDOW_SUMMARY;

  const keywordRows = await serpKeywordRepo.findByIds(positions.serpKeywordIds);
  const normalizedKeywords = [
    ...new Set(keywordRows.map((k) => k.normalizedKeyword)),
  ];
  const volumeRows =
    await serpKeywordRepo.findVolumesByNormalizedKeywords(normalizedKeywords);

  return summarizeSerpWindowFromPositions({
    positions,
    keywordRows,
    volumeRows,
  });
}

export type SerpComparisonDeltas = {
  /** current - previous; negative = improved (lower rank number is better), matching calculateProjectPerformanceKpiDeltas' positionDelta convention. */
  avgPositionDelta: number | null;
  /** current - previous; positive = improved (higher visibility is better). */
  visibilityScoreDelta: number | null;
  /** current - previous, last complete (no unknown keyword) day per window. */
  rankingCountDelta: number | null;
  /** current - previous daily (unweighted) visibility, last complete day per window. */
  latestVisibilityDelta: number | null;
  /** current - previous, last complete day per window; negative = improved. */
  latestAvgPositionDelta: number | null;
  /** current - previous, last comparable day per window. */
  top1Delta: number | null;
  top3Delta: number | null;
  top10Delta: number | null;
  pagesTop10Delta: number | null;
};

export type SerpComparisonResult = {
  summary: SerpWindowSummary;
  comparisonSummary: SerpWindowSummary;
  deltas: SerpComparisonDeltas;
};

function buildComparisonResult(
  summary: SerpWindowSummary,
  comparisonSummary: SerpWindowSummary,
  currentTrend: readonly SerpTrendPoint[],
  comparisonTrend: readonly SerpTrendPoint[],
): SerpComparisonResult {
  const avgPositionDelta =
    summary.avgPosition !== null && comparisonSummary.avgPosition !== null
      ? Math.round((summary.avgPosition - comparisonSummary.avgPosition) * 10) /
        10
      : null;
  const visibilityScoreDelta =
    summary.rankedCount > 0 &&
    comparisonSummary.rankedCount > 0 &&
    summary.visibilityScore !== null &&
    comparisonSummary.visibilityScore !== null
      ? Math.round(
          (summary.visibilityScore - comparisonSummary.visibilityScore) * 10,
        ) / 10
      : null;
  return {
    summary,
    comparisonSummary,
    deltas: {
      avgPositionDelta,
      visibilityScoreDelta,
      // Only complete days are compared.
      ...latestDayDeltas(currentTrend, comparisonTrend),
    },
  };
}

/**
 * Window summary for the current filter range plus the comparison window
 * GSC's compare mode implies (previous equal-length period, or same period
 * one year back — server/utils/project-performance-filters.ts's
 * getProjectPerformanceComparisonDateRange, reused verbatim so SERP's
 * "previous"/"year" means exactly what it means on every GSC page), and the
 * deltas between them.
 */
export async function getProjectSerpComparison(
  projectId: number,
  domain: string,
  filters: { startDate: string; endDate: string; compare: "previous" | "year" },
): Promise<SerpComparisonResult> {
  const comparisonRange = getProjectPerformanceComparisonDateRange(filters);

  const [summary, comparisonSummary, currentTrend, comparisonTrend] =
    await Promise.all([
      getProjectSerpWindowSummary(
        projectId,
        domain,
        filters.startDate,
        filters.endDate,
      ),
      getProjectSerpWindowSummary(
        projectId,
        domain,
        comparisonRange.startDate,
        comparisonRange.endDate,
      ),
      getProjectSerpTrend(
        projectId,
        domain,
        filters.startDate,
        filters.endDate,
      ),
      getProjectSerpTrend(
        projectId,
        domain,
        comparisonRange.startDate,
        comparisonRange.endDate,
      ),
    ]);

  return buildComparisonResult(
    summary,
    comparisonSummary,
    currentTrend,
    comparisonTrend,
  );
}

/**
 * Complete payload for `GET /api/projects/[cuid]/serp-trend`: loads shared
 * project metadata once and runs `loadCarriedPositions` once for the current
 * window and once for the comparison window (keeping each window's carry-over
 * boundary independent for both `"previous"` and `"year"` comparisons), then
 * derives trend, window summaries, deltas, and latest-day breakdown from those
 * two loads.
 */
export async function getProjectSerpTrendBundle(
  projectId: number,
  domain: string,
  filters: { startDate: string; endDate: string; compare: "previous" | "year" },
): Promise<SerpTrendResponse> {
  const [tracked, measurementDepth] = await Promise.all([
    trackedKeywordRepo.listActiveSerpKeywordIdsByProject(projectId),
    serpDepthOfProject(projectId),
  ]);
  const serpKeywordIds = [...new Set(tracked.map((t) => t.serpKeywordId))];
  if (serpKeywordIds.length === 0) {
    return {
      trend: [],
      summary: EMPTY_WINDOW_SUMMARY,
      comparisonSummary: EMPTY_WINDOW_SUMMARY,
      deltas: {
        avgPositionDelta: null,
        visibilityScoreDelta: null,
        ...latestDayDeltas([], []),
      },
      latestDay: {
        measuredOn: null,
        rankBuckets: emptyRankBuckets(),
        featureCounts: {},
      },
      measurementDepth,
    };
  }

  const comparisonRange = getProjectPerformanceComparisonDateRange(filters);
  const keywordRowsPromise = serpKeywordRepo.findByIds(serpKeywordIds);
  const volumeRowsPromise = keywordRowsPromise.then((rows) => {
    const normalizedKeywords = [
      ...new Set(rows.map((k) => k.normalizedKeyword)),
    ];
    return serpKeywordRepo.findVolumesByNormalizedKeywords(normalizedKeywords);
  });

  const currentPositionsPromise = loadCarriedPositions(
    projectId,
    domain,
    filters.startDate,
    filters.endDate,
    {
      serpKeywordIds,
      units: keywordRowsPromise,
      measurementDepth,
    },
  );
  const currentTrendPromise = currentPositionsPromise.then((positions) =>
    positions ? buildSerpTrend(positions) : [],
  );
  const latestDayPromise = Promise.all([
    currentPositionsPromise,
    currentTrendPromise,
    keywordRowsPromise,
  ]).then(([positions, trend, units]) =>
    getProjectSerpLatestDayBreakdown(
      projectId,
      domain,
      filters.startDate,
      filters.endDate,
      {
        trend,
        serpKeywordIds,
        measurementDepth,
        measurements: positions?.measurements,
        units,
      },
    ),
  );

  const [
    keywordRows,
    volumeRows,
    currentPositions,
    trend,
    comparisonPositions,
    latestDay,
  ] = await Promise.all([
    keywordRowsPromise,
    volumeRowsPromise,
    currentPositionsPromise,
    currentTrendPromise,
    loadCarriedPositions(
      projectId,
      domain,
      comparisonRange.startDate,
      comparisonRange.endDate,
      {
        serpKeywordIds,
        units: keywordRowsPromise,
        measurementDepth,
      },
    ),
    latestDayPromise,
  ]);

  const comparisonTrend = comparisonPositions
    ? buildSerpTrend(comparisonPositions)
    : [];

  const summary = summarizeSerpWindowFromPositions({
    positions: currentPositions,
    trend,
    keywordRows,
    volumeRows,
  });
  const comparisonSummary = summarizeSerpWindowFromPositions({
    positions: comparisonPositions,
    trend: comparisonTrend,
    keywordRows,
    volumeRows,
  });

  const comparison = buildComparisonResult(
    summary,
    comparisonSummary,
    trend,
    comparisonTrend,
  );

  return {
    trend,
    summary: comparison.summary,
    comparisonSummary: comparison.comparisonSummary,
    deltas: comparison.deltas,
    latestDay,
    measurementDepth,
  };
}
