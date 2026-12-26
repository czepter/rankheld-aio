/** What the SERP Tracking overview shows, derived from its three requests. */
import type { CompetitorBoard } from "~~/server/services/serp/competitor-board";
import {
  isCompleteTrendDay,
  lastCompleteDay,
} from "~~/shared/utils/complete-day";
import {
  shouldDownsampleToWeeks,
  weekStartIso,
} from "~~/shared/utils/competitor-board";
import { daySpan } from "~~/shared/utils/day-span";
import type {
  SerpComparisonDeltas,
  SerpFeatureFlag,
  SerpLatestDayBreakdown,
  SerpRankBuckets,
  SerpTrendPoint,
  TrackedKeywordDto,
} from "~~/shared/types/serp-rankings";
import { rangeWithinDepth } from "~~/shared/utils/serp-depth";
import {
  byLargestMovement,
  keywordMovement,
  movedUp,
  movementEnds,
  movementPlaces,
  type RankMovement,
} from "~~/shared/utils/rank-movement";
import type { SerpKpiCard } from "~/composables/useSerpKpiCards";
import { shiftIsoDay } from "./iso-day";
import { displayProjectRelativeUrl } from "./prototype-format";
import {
  deltaTone,
  formatCountDelta,
  type DeltaTranslate,
} from "~~/shared/utils/rh-delta";
import { dailySeries, formatShortDay, type RhSeriesColor } from "./rh-chart";
import { serpFeatureLabel } from "./serp-feature-labels";
import { headlineTiles } from "./serp-headline";
import { blankKpi, type SectionKpi, type SectionState } from "./section-state";

/** The page's translator; every visible text goes through it. */
export type Translate = (
  key: string,
  named?: Record<string, string | number>,
  plural?: number,
) => string;

const t_ = (key: string) => `serp.overview.${key}`;

const count = (value: number) => value.toLocaleString("de-DE");

const oneDecimal = (value: number) =>
  value.toLocaleString("de-DE", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });

type Window = { startDate: string; endDate: string };

/* ── Days with counts ──────────────────────────────────────────────────── */

type CountedDay = SerpTrendPoint & {
  rankingCount: number;
  top3: number;
  top10: number;
};

/**
 * The server sends no counts for a day with an unknown result. Every other day
 * is drawn, however many keywords it measured.
 */
const hasCounts = (point: SerpTrendPoint): point is CountedDay =>
  point.rankingCount !== null && point.top3 !== null && point.top10 !== null;

/* ── Ranking distribution per week ─────────────────────────────────────── */

/** The ISO 8601 week number: week 1 holds the year's first Thursday. */
export function isoWeekNumber(date: string) {
  const thursday = shiftIsoDay(weekStartIso(date), 3);
  const yearStart = Date.parse(`${thursday.slice(0, 4)}-01-01T00:00:00Z`);
  const days = (Date.parse(`${thursday}T00:00:00Z`) - yearStart) / 86_400_000;
  return Math.floor(days / 7) + 1;
}

const DISTRIBUTION_SERIES: Array<{
  key: "top3" | "top10" | "top100";
  color: RhSeriesColor;
}> = [
  { key: "top3", color: "blue" },
  { key: "top10", color: "blue2" },
  { key: "top100", color: "blue3" },
];

/**
 * The steps of the distribution chart for the depth the project measures at
 * (RANKH-134): "11–{depth}" only when the depth reaches past 10. Positions
 * below the depth never reach this chart: the reads cut them to the depth
 * (RANKH-106), so they count as not found, as on a shared page.
 */
export const distributionSeries = (depth: number) =>
  DISTRIBUTION_SERIES.filter(
    (series) => series.key !== "top100" || rangeWithinDepth(11, 100, depth),
  );

/**
 * One entry per ISO week from the first to the last measured one. A week shows
 * its counted day with the most measured keywords (the newest of a tie);
 * without one it is a gap, not three zeros. The week of the newest complete day
 * shows that day, so the newest bar counts what the tiles count.
 */
export function weeklyDistribution(trend: readonly SerpTrendPoint[]) {
  if (trend.length === 0) return [];
  const dates = trend.map((point) => point.date).sort();
  const last = weekStartIso(dates.at(-1)!);
  const newest = lastCompleteDay(
    [...trend].sort((a, b) => a.date.localeCompare(b.date)),
    (point) => isCompleteTrendDay(point) && hasCounts(point),
  ) as CountedDay | null;

  const weeks = [];
  for (
    let start = weekStartIso(dates[0]!);
    start <= last;
    start = shiftIsoDay(start, 7)
  ) {
    const fullest =
      trend
        .filter(
          (point): point is CountedDay =>
            weekStartIso(point.date) === start && hasCounts(point),
        )
        .sort(
          (a, b) =>
            b.trackedCount - a.trackedCount || b.date.localeCompare(a.date),
        )[0] ?? null;
    const day =
      newest && weekStartIso(newest.date) === start ? newest : fullest;

    weeks.push({
      start,
      week: isoWeekNumber(start),
      day: day?.date ?? null,
      measured: day?.trackedCount ?? null,
      values: day
        ? [day.top3, day.top10 - day.top3, day.rankingCount - day.top10]
        : null,
    });
  }
  return weeks;
}

export type DistributionWeek = ReturnType<typeof weeklyDistribution>[number];

export function distributionBars(
  t: Translate,
  weeks: DistributionWeek[],
  depth: number,
) {
  const steps = distributionSeries(depth).length;
  return weeks.map((week) => {
    const label = t(t_("distribution.week"), { week: week.week });
    const values = week.values?.slice(0, steps) ?? null;
    return {
      key: week.start,
      label,
      text: values
        ? t(
            t_(
              steps === 3
                ? "distribution.barText"
                : "distribution.barTextTop10",
            ),
            {
              week: label,
              date: formatShortDay(week.day!),
              top3: count(values[0]!),
              top10: count(values[1]!),
              top100: count(values[2] ?? 0),
              depth,
            },
          )
        : t(t_("distribution.gapText"), { week: label }),
      values,
    };
  });
}

/** A step's name in the legend and the table: "11–30" at depth 30. */
export const distributionStepLabel = (
  t: Translate,
  key: (typeof DISTRIBUTION_SERIES)[number]["key"],
  depth: number,
) => t(t_(`distribution.steps.${key}`), { depth });

/* ── Positions of the newest complete day ──────────────────────────────── */

const RANK_BUCKETS: Array<{
  key: Exclude<keyof SerpRankBuckets, "unranked">;
  from: number;
  to: number;
}> = [
  { key: "top1", from: 1, to: 1 },
  { key: "top2to3", from: 2, to: 3 },
  { key: "top4to10", from: 4, to: 10 },
  { key: "top11to20", from: 11, to: 20 },
  { key: "top21to50", from: 21, to: 50 },
  { key: "top51to100", from: 51, to: 100 },
];

/**
 * The rows of the day's position table as far as the depth reaches
 * (RANKH-134): at depth 30 "21 – 30" and no "51 – 100". The reads already cut
 * positions below the depth to "not found" (RANKH-106); should a count for a
 * range past the depth arrive all the same, it is added to the last row, which
 * names the depth, rather than dropped. `checkedDepth`, the day's shallowest
 * checked list, names the last row when shorter: a keyword missing from a list
 * that ended at 30 is not in the top 30, not "not in the top 50" (RANKH-169).
 */
export function rankBucketRows(
  t: Translate,
  buckets: SerpRankBuckets,
  depth: number,
  checkedDepth: number | null = null,
) {
  let past = 0;
  const rows = RANK_BUCKETS.flatMap(({ key, from, to }) => {
    const range = rangeWithinDepth(from, to, depth);
    if (!range) {
      past += buckets[key];
      return [];
    }
    return [
      {
        key,
        label:
          range.from === range.to
            ? t(t_("buckets.single"), { from: range.from })
            : t(t_("buckets.range"), range),
        count: buckets[key],
      },
    ];
  });
  return [
    ...rows,
    {
      key: "unranked",
      label: t(t_("buckets.unranked"), {
        depth: Math.min(depth, checkedDepth ?? depth),
      }),
      count: buckets.unranked + past,
    },
  ];
}

/* ── KPI strip ─────────────────────────────────────────────────────────── */

const stateNote = (t: Translate, state: SectionState) =>
  t(t_(state === "failed" ? "failed" : "loading"));

/** A count's share of the keywords measured on the same day. */
const meterOf = (value: number | null, keywords: number) =>
  value !== null && keywords > 0 ? (value / keywords) * 100 : null;

/**
 * The page's first strip, figure for figure the one of a shared overview: the
 * counts, Keywords and position as of the newest day without an unknown
 * result, the visibility as the competitor
 * board computes it (weighted by search volume). The changes compare with the
 * comparison period of the date filter.
 */
export function serpStrip(
  t: Translate,
  input: {
    trendState: SectionState;
    trend: readonly SerpTrendPoint[];
    latestDay: SerpLatestDayBreakdown | null;
    deltas: SerpComparisonDeltas;
    boardState: SectionState;
    board: CompetitorBoard | null;
  },
): SectionKpi[] {
  const { trendState, boardState, board, latestDay } = input;
  const ready = trendState === "ready";
  const trend = ready ? input.trend : [];
  const day = lastCompleteDay(trend, isCompleteTrendDay);
  /* Without a measurement the board sends 0, which is no visibility of 0 %. */
  const own =
    boardState === "ready" && board && board.meta.lastMeasuredAt !== null
      ? board.ranking.find((row) => row.own)
      : undefined;
  /* Without a counted day every tracked keyword, as the shared page counts. */
  const tracking =
    ready && latestDay
      ? Object.values(latestDay.rankBuckets).reduce((sum, n) => sum + n, 0)
      : null;

  const translate: DeltaTranslate = (key, named, plural) =>
    t(key, named as Record<string, string | number>, plural);
  const tiles = headlineTiles(translate, {
    values: {
      keywords: day?.trackedCount ?? tracking,
      visibility: own?.visibility ?? null,
      averagePosition: day?.avgPosition ?? null,
      top3: day?.top3 ?? null,
      top10: day?.top10 ?? null,
    },
    changes: {
      visibility: own?.visibilityDelta ?? null,
      averagePosition: ready ? input.deltas.latestAvgPositionDelta : null,
      top3: ready ? input.deltas.top3Delta : null,
      top10: ready ? input.deltas.top10Delta : null,
    },
  });

  return tiles.map((tile): SectionKpi => {
    const { key } = tile;
    const label = t(t_(`kpi.${key}`));
    const visibility = key === "visibility";
    const explain = visibility
      ? {
          info: t(t_("visibilityInfo")),
          infoLabel: t(t_("infoLabel"), { label }),
        }
      : {};

    /* Measured, but on no day with every position known. */
    if (visibility && own?.visibility === null) {
      return {
        ...blankKpi(key, label),
        value: t("serp.keywordsPage.rank.unknown"),
        ...explain,
      };
    }

    if (tile.value === "—") {
      const state = visibility ? boardState : trendState;
      const note =
        state !== "ready" || (visibility && !board)
          ? stateNote(t, state)
          : t(t_(visibility ? "noMeasurement" : "noComparableDay"));
      return { ...blankKpi(key, label, note), ...explain };
    }

    return {
      ...tile,
      label,
      ...explain,
      ...(visibility ? { unit: "%", meter: own!.visibility } : {}),
      ...(key === "top3" || key === "top10"
        ? { meter: meterOf(day![key], day!.trackedCount) }
        : {}),
      ...(key === "averagePosition"
        ? {
            spark: dailySeries(trend, null, (point) => point.avgPosition),
            sparkInverted: true,
          }
        : {}),
    };
  });
}

/**
 * The two counts of the newest comparable day that lead the second strip, with
 * their change against the comparison period.
 */
export function serpDayKpis(
  t: Translate,
  state: SectionState,
  trend: readonly SerpTrendPoint[],
  deltas: SerpComparisonDeltas,
): SectionKpi[] {
  const day =
    state === "ready" ? lastCompleteDay(trend, isCompleteTrendDay) : null;

  return (["top1", "pagesTop10"] as const).map((key) => {
    const label = t(t_(`kpi.${key}`));
    const value = day?.[key] ?? null;
    if (value === null) {
      return blankKpi(
        key,
        label,
        state === "ready" ? t(t_("noComparableDay")) : stateNote(t, state),
      );
    }
    const delta = deltas[`${key}Delta`];
    return {
      key,
      label,
      value: count(value),
      change: delta === null ? null : formatCountDelta(delta),
      tone: deltaTone(delta, { digits: 0 }),
      /* Pages per keyword are no share, so they get a line, not a meter. */
      ...(key === "top1"
        ? { meter: meterOf(value, day!.trackedCount) }
        : { spark: dailySeries(trend, null, (point) => point.pagesTop10) }),
    };
  });
}

/* ── Visibility against competitors ────────────────────────────────────── */

const LINE_COLORS: RhSeriesColor[] = ["blue", "orange", "grey"];

/**
 * The own domain and the two most visible competitors, with every point the
 * board has: one per measured day, or per week in long windows.
 */
export function visibilityLines(board: CompetitorBoard | null, window: Window) {
  const weekly = shouldDownsampleToWeeks(window.startDate, window.endDate);
  const empty = { weekly, series: [], dates: [], rows: [] };
  const own = board?.series.find((series) => series.own);
  if (!board || !own || board.meta.lastMeasuredAt === null) return empty;

  const participants = [
    { series: own, name: board.ownDomain || own.domain },
    ...board.ranking
      .filter((row) => !row.own)
      .slice(0, 2)
      .flatMap((row) => {
        const series = board.series.find(
          (entry) => !entry.own && entry.domain === row.domain,
        );
        return series ? [{ series, name: row.label ?? row.domain }] : [];
      }),
  ];

  const series = participants.map((participant, index) => ({
    key: participant.series.domain || "own",
    name: participant.name,
    color: LINE_COLORS[index]!,
    own: participant.series.own,
    points: participant.series.points.map((point) => ({
      date: point.date,
      value: point.visibility,
    })),
    /* Why a point is blank (RANKH-160); absent from an older response. */
    gaps: participant.series.gaps ?? [],
  }));
  const dates = series[0]!.points.map((point) => point.date).sort();

  return {
    weekly,
    series: dates.length > 0 ? series : [],
    dates,
    rows: [...dates].reverse().map((date) => ({
      date,
      /* Null is an unknown position, undefined a day without a point. */
      values: series.map(
        (line) => line.points.find((point) => point.date === date)?.value,
      ),
    })),
  };
}

export const formatVisibility = (
  value: number | null | undefined,
  unknown: string,
) => {
  if (value === undefined) return "—";
  return value === null ? unknown : `${oneDecimal(value)} %`;
};

/* ── Winners and losers ────────────────────────────────────────────────── */

export const MOVER_ROWS = 4;

type MovedKeyword = TrackedKeywordDto & { movement: RankMovement };

/**
 * Moved, left or entered a complete list (RANKH-148): the shared rule, so the
 * lists agree with "Bewegte Keywords" and the shared overview.
 */
const moved = (keyword: TrackedKeywordDto): keyword is MovedKeyword =>
  keywordMovement(keyword) !== null;

/** Largest first; "4 → 30+" counts as at least 27 places at depth 30. */
const byMovement = (a: MovedKeyword, b: MovedKeyword) =>
  byLargestMovement(a.movement, b.movement);

/**
 * The chip of a mover: the places of a real difference, or what happened when
 * the keyword left or entered the list. No made-up difference is shown.
 */
export function movementChip(t: Translate, movement: RankMovement) {
  switch (movement.kind) {
    case "moved":
      return formatCountDelta(movement.from - movement.to);
    case "entered":
      return t(t_("movers.entered"));
    case "left":
      return t(t_("movers.left"));
  }
}

export function serpMovers(
  t: Translate,
  keywords: readonly TrackedKeywordDto[],
  domain: string,
) {
  const rows = (list: MovedKeyword[]) =>
    list.slice(0, MOVER_ROWS).map((keyword) => ({
      id: keyword.id,
      measuredOn: keyword.measuredOn,
      keyword: keyword.keyword,
      secondary: [
        t(t_("movers.position"), movementEnds(keyword.movement)),
        keyword.rankingUrl
          ? displayProjectRelativeUrl(keyword.rankingUrl, domain)
          : null,
      ]
        .filter(Boolean)
        .join(" · "),
      chip: movementChip(t, keyword.movement),
      tone: movedUp(keyword.movement) ? ("ok" as const) : ("bad" as const),
    }));
  const candidates = keywords.filter(moved);
  const winners = rows(
    candidates.filter((keyword) => movedUp(keyword.movement)).sort(byMovement),
  );
  const losers = rows(
    candidates.filter((keyword) => !movedUp(keyword.movement)).sort(byMovement),
  );

  return {
    winners,
    losers,
    /* The days of the rows a list shows, not of all that moved (RANKH-144). */
    winnersAsOf: daySpan(winners.map((row) => row.measuredOn)),
    losersAsOf: daySpan(losers.map((row) => row.measuredOn)),
  };
}

/* ── Keyword list views the overview links to ──────────────────────────── */

type KeywordView = {
  key: string;
  matches: (keyword: TrackedKeywordDto) => boolean;
  /** Without one the list keeps its order by search volume. */
  sort?: (a: TrackedKeywordDto, b: TrackedKeywordDto) => number;
  /**
   * The column the list is sorted by when the view opens; without one by
   * position. The user's own choice of column goes first.
   */
  initialSort?: { columnKey: "change"; direction: "asc" | "desc" };
};

/**
 * What the Δ column sorts by: the places a keyword gained (positive) or lost,
 * leaving or entering the list counted as in the SERP overview ("4 → 30+" at
 * depth 30 at least 27 lost, `movementPlaces`), else the plain difference.
 */
export const keywordChangeSortValue = (keyword: {
  change: number | null;
  movement: RankMovement | null;
}): number | null =>
  keyword.movement ? movementPlaces(keyword.movement) : keyword.change;

/** One step of the distribution chart: 1–3, 4–10 or 11 and below. */
const rankBand = (min: number, max: number) => (keyword: TrackedKeywordDto) =>
  keyword.position !== null &&
  keyword.position >= min &&
  keyword.position <= max;

/* The first three are the steps of the distribution chart, then what left the
   top 10 (linked from "Maßnahmen"), then the winners and losers; each matches
   what its figure counts. The third step counts every ranking keyword past
   10 (`rankingCount - top10`), so its view has no end either: the positions
   reach no further than the depth, which its label names. */
const KEYWORD_VIEWS: KeywordView[] = [
  { key: "top3", matches: rankBand(1, 3) },
  { key: "top10", matches: rankBand(4, 10) },
  { key: "top100", matches: rankBand(11, Infinity) },
  {
    key: "leftTop10",
    matches: (keyword) =>
      keyword.active &&
      !keyword.pending &&
      keyword.previousPosition !== null &&
      keyword.previousPosition <= 10 &&
      (keyword.position === null || keyword.position > 10) &&
      /* A list that ended early without the page cannot say where it is, as
         in the recommendation that links here. */
      !keyword.positionUnknown,
  },
  /* Ordered as the overview lists them, largest movement first: by the Δ
     column, so "4 → 30+" stands before "5 → 25" (RANKH-137). */
  {
    key: "winners",
    matches: (keyword) => moved(keyword) && movedUp(keyword.movement),
    sort: (a, b) => byMovement(a as MovedKeyword, b as MovedKeyword),
    initialSort: { columnKey: "change", direction: "desc" },
  },
  {
    key: "losers",
    matches: (keyword) => moved(keyword) && !movedUp(keyword.movement),
    sort: (a, b) => byMovement(a as MovedKeyword, b as MovedKeyword),
    initialSort: { columnKey: "change", direction: "asc" },
  },
];

/**
 * What a `?view=` value of the keyword list stands for, or null. "top100" is
 * the step "11–{depth}", which a depth of 10 does not have.
 */
export const keywordView = (value: unknown, depth: number) =>
  KEYWORD_VIEWS.find(
    (view) =>
      view.key === value &&
      (view.key !== "top100" || rangeWithinDepth(11, 100, depth) !== null),
  ) ?? null;

/* ── Further figures: a second, compact strip ──────────────────────────── */

const EXTRA_KEYS = ["ranking", "pagesTop3", "volatility", "moved"];

/** The daily value behind an extra tile; volatility and moved are no daily counts. */
const EXTRA_SPARKS: Record<string, (point: SerpTrendPoint) => number | null> = {
  ranking: (point) => point.rankingCount,
  pagesTop3: (point) => point.pagesTop3,
};

/** The explanation behind a tile's info button. */
const EXTRA_INFO: Record<string, string> = {
  volatility: "volatilityInfo",
  moved: "movedInfo",
};

/** Days one point of the volatility line looks back, itself included. */
const VOLATILITY_DAYS = 7;

/**
 * The volatility of the last seven days for each calendar day of the trend:
 * the population standard deviation of the days' average positions, like the
 * window's figure. A point needs seven days of the trend behind it, so the
 * first six days are gaps rather than shorter, noisier windows. Days without
 * a position are left out; fewer than two leave a gap.
 */
export function rollingVolatility(trend: readonly SerpTrendPoint[]) {
  const positions = dailySeries(trend, null, (point) => point.avgPosition);
  return positions.map((_, index) => {
    if (index < VOLATILITY_DAYS - 1) return null;
    const values = positions
      .slice(index - VOLATILITY_DAYS + 1, index + 1)
      .filter((value): value is number => value !== null);
    if (values.length < 2) return null;
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const variance =
      values.reduce((sum, value) => sum + (value - mean) ** 2, 0) /
      values.length;
    return Math.sqrt(variance);
  });
}

/** A change of the volatility in words: lower is steadier, so no sign. */
function volatilityChange(t: Translate, delta: number) {
  const rounded = Math.round(delta * 10) / 10;
  if (rounded === 0) return "±0";
  return t(t_(rounded < 0 ? "extras.steadier" : "extras.restless"), {
    value: oneDecimal(Math.abs(rounded)),
  });
}

/** The window's volatility and the one of the comparison window. */
export type VolatilityPair = {
  current: number | null;
  previous: number | null;
};

/**
 * Further values of the second strip. A change is only written when there
 * is one; the volatility and the moved keywords carry an explanation.
 */
export function serpExtraKpis(
  t: Translate,
  cards: readonly SerpKpiCard[],
  deltas: SerpComparisonDeltas,
  trend: readonly SerpTrendPoint[] = [],
  volatility: VolatilityPair = { current: null, previous: null },
  /** The "Stand …" line of the moved keywords: they name their own days. */
  movedAsOf = "",
): SectionKpi[] {
  const volatilityDelta =
    volatility.current === null || volatility.previous === null
      ? null
      : volatility.current - volatility.previous;
  const changes: Record<
    string,
    { change: string; tone: SectionKpi["tone"] } | null
  > = {
    ranking:
      deltas.rankingCountDelta === null
        ? null
        : {
            change: formatCountDelta(deltas.rankingCountDelta),
            tone: deltaTone(deltas.rankingCountDelta, { digits: 0 }),
          },
    volatility:
      volatilityDelta === null
        ? null
        : {
            change: volatilityChange(t, volatilityDelta),
            tone: deltaTone(volatilityDelta, {
              lowerIsBetter: true,
              digits: 1,
            }),
          },
  };

  return EXTRA_KEYS.flatMap((key) => {
    const card = cards.find((candidate) => candidate.key === key);
    if (!card) return [];
    const pick = EXTRA_SPARKS[key];
    const info = EXTRA_INFO[key];
    /* The moved keywords have no better or worse direction: the card's own
       "up, down" text is the change and stays neutral. */
    const change =
      key === "moved"
        ? card.change
          ? { change: card.change, tone: "neutral" as const }
          : null
        : changes[key];
    return [
      {
        key,
        label: card.label,
        ...(info
          ? {
              info: t(t_(info)),
              infoLabel: t(t_("infoLabel"), { label: card.label }),
            }
          : {}),
        /* The tiles' averages carry a decimal point; this page writes a
           comma, like every other number on it. */
        value: card.value.replace(/^(\d+)\.(\d)$/, "$1,$2"),
        change: change?.change ?? null,
        tone: change?.tone ?? "neutral",
        ...(key === "moved" && movedAsOf ? { note: movedAsOf } : {}),
        ...(pick
          ? {
              spark: dailySeries(trend, null, pick),
              sparkInverted: false,
            }
          : key === "volatility"
            ? { spark: rollingVolatility(trend), sparkInverted: false }
            : {}),
      },
    ];
  });
}

/* ── SERP features ─────────────────────────────────────────────────────── */

export function serpFeatureRows(
  t: Translate,
  latestDay: SerpLatestDayBreakdown,
  trend: readonly SerpTrendPoint[],
) {
  const measured =
    trend.find((point) => point.date === latestDay.measuredOn)?.trackedCount ??
    0;

  return (
    Object.entries(latestDay.featureCounts) as [SerpFeatureFlag, number][]
  )
    .filter(([, features]) => features > 0)
    .sort(([, a], [, b]) => b - a)
    .map(([feature, features]) => {
      /* The two counts come from different queries; a share above 100 % would
         show they do not fit, so then there is none. */
      const share =
        measured > 0 && features <= measured
          ? Math.round((features / measured) * 100)
          : null;
      return {
        key: feature,
        label: serpFeatureLabel(t, feature),
        value: count(features),
        secondary:
          share === null
            ? undefined
            : t(t_("featuresShare"), { share, n: count(measured) }, measured),
      };
    });
}
