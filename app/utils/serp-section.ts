/** What the SERP Tracking overview shows, derived from its three requests. */
import type { CompetitorBoard } from "~~/server/services/serp/competitor-board";
import {
  shouldDownsampleToWeeks,
  weekStartIso,
} from "~~/shared/utils/competitor-board";
import type {
  SerpComparisonDeltas,
  SerpFeatureFlag,
  SerpLatestDayBreakdown,
  SerpTrendPoint,
  TrackedKeywordDto,
} from "~~/shared/types/serp-rankings";
import type { SerpKpiCard } from "~/composables/useSerpKpiCards";
import { shiftIsoDay } from "./iso-day";
import { serpBasis, serpTrackingKpis } from "./overview-kpis";
import { serpWeekOverWeek, type SerpWeekKey } from "./overview-serp";
import { displayProjectRelativeUrl } from "./prototype-format";
import { deltaTone, formatCountDelta, formatPointDelta } from "./rh-delta";
import { formatShortDay, type RhSeriesColor } from "./rh-chart";
import { SERP_FEATURE_LABELS } from "./serp-feature-labels";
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

/* ── Comparable days ───────────────────────────────────────────────────── */

/**
 * A day or week is only drawn if it measured at least this share of the
 * window's fullest day. Keywords with different frequencies would otherwise
 * draw drops that never happened.
 */
export const COMPARABLE_SHARE = 0.9;

export const fullCount = (trend: readonly SerpTrendPoint[]) =>
  Math.max(0, ...trend.map((point) => point.trackedCount));

const measuredEnough = (point: SerpTrendPoint | undefined, full: number) =>
  full > 0 &&
  point !== undefined &&
  point.trackedCount >= COMPARABLE_SHARE * full;

type ComparableDay = SerpTrendPoint & {
  rankingCount: number;
  top3: number;
  top10: number;
};

export const isComparableDay = (
  point: SerpTrendPoint,
  full: number,
): point is ComparableDay =>
  point.rankingCount !== null &&
  point.top3 !== null &&
  point.top10 !== null &&
  measuredEnough(point, full);

/* ── Ranking distribution per week ─────────────────────────────────────── */

/** The ISO 8601 week number: week 1 holds the year's first Thursday. */
export function isoWeekNumber(date: string) {
  const thursday = shiftIsoDay(weekStartIso(date), 3);
  const yearStart = Date.parse(`${thursday.slice(0, 4)}-01-01T00:00:00Z`);
  const days = (Date.parse(`${thursday}T00:00:00Z`) - yearStart) / 86_400_000;
  return Math.floor(days / 7) + 1;
}

export const DISTRIBUTION_SERIES: Array<{
  key: "top3" | "top10" | "top100";
  color: RhSeriesColor;
}> = [
  { key: "top3", color: "blue" },
  { key: "top10", color: "blue2" },
  { key: "top100", color: "blue3" },
];

/**
 * One entry per ISO week from the first to the last measured one. A week shows
 * its comparable day with the most measured keywords (the newest of a tie);
 * without one it is a gap, not three zeros.
 */
export function weeklyDistribution(trend: readonly SerpTrendPoint[]) {
  if (trend.length === 0) return [];
  const full = fullCount(trend);
  const dates = trend.map((point) => point.date).sort();
  const last = weekStartIso(dates.at(-1)!);

  const weeks = [];
  for (
    let start = weekStartIso(dates[0]!);
    start <= last;
    start = shiftIsoDay(start, 7)
  ) {
    const day =
      trend
        .filter(
          (point): point is ComparableDay =>
            weekStartIso(point.date) === start && isComparableDay(point, full),
        )
        .sort(
          (a, b) =>
            b.trackedCount - a.trackedCount || b.date.localeCompare(a.date),
        )[0] ?? null;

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

export function distributionBars(t: Translate, weeks: DistributionWeek[]) {
  return weeks.map((week) => {
    const label = t(t_("distribution.week"), { week: week.week });
    return {
      key: week.start,
      label,
      text: week.values
        ? t(t_("distribution.barText"), {
            week: label,
            date: formatShortDay(week.day!),
            top3: count(week.values[0]!),
            top10: count(week.values[1]!),
            top100: count(week.values[2]!),
          })
        : t(t_("distribution.gapText"), { week: label }),
      values: week.values,
    };
  });
}

/* ── KPI strip ─────────────────────────────────────────────────────────── */

const WEEK_KPIS: SerpWeekKey[] = ["top1", "top3", "top10", "pagesTop10"];

const stateNote = (t: Translate, state: SectionState) =>
  t(t_(state === "failed" ? "failed" : "loading"));

function countKpis(
  t: Translate,
  state: SectionState,
  trend: readonly SerpTrendPoint[],
): SectionKpi[] {
  const label = (key: string) => t(t_(`kpi.${key}`));
  const without = (note: string) =>
    WEEK_KPIS.map((key) => blankKpi(key, label(key), note));

  if (state !== "ready") return without(stateNote(t, state));
  const basis = serpBasis(trend);
  if (!basis) return without(t(t_("noComparableDay")));

  return serpTrackingKpis(trend).map((kpi) => {
    const key = kpi.key as SerpWeekKey;
    const { value } = serpWeekOverWeek(trend, key);
    /* A share of the keywords measured that same day. Pages per keyword are
       no share, so that number has no meter. */
    const share =
      key !== "pagesTop10" && value !== null && basis.keywords > 0
        ? (value / basis.keywords) * 100
        : null;
    return { ...kpi, label: label(key), meter: share };
  });
}

/**
 * Visibility as the competitor board computes it, weighted by search volume:
 * the same number the chart next to it draws. Without a measurement the server
 * sends 0, which is no visibility of 0 percent.
 */
function visibilityKpi(
  t: Translate,
  state: SectionState,
  board: CompetitorBoard | null,
): SectionKpi {
  const key = "visibility";
  const label = t(t_("kpi.visibility"));
  const explain = {
    info: t(t_("visibilityInfo")),
    infoLabel: t(t_("infoLabel"), { label }),
  };
  const without = (note: string) => ({
    ...blankKpi(key, label, note),
    ...explain,
  });

  if (state !== "ready" || !board) return without(stateNote(t, state));
  const own = board.ranking.find((row) => row.own);
  if (board.meta.lastMeasuredAt === null || !own) {
    return without(t(t_("noMeasurement")));
  }

  const delta = own.visibilityDelta;
  return {
    key,
    label,
    ...explain,
    value: oneDecimal(own.visibility),
    unit: "%",
    meter: own.visibility,
    /* The note below names the unit, so the number stands alone. */
    change:
      delta === null ? null : formatPointDelta(delta).replace(/ Punkte?$/, ""),
    tone: deltaTone(delta, { digits: 1 }),
    note: delta === null ? undefined : t(t_("visibilityNote")),
  };
}

export const serpStrip = (
  t: Translate,
  input: {
    trendState: SectionState;
    trend: readonly SerpTrendPoint[];
    boardState: SectionState;
    board: CompetitorBoard | null;
  },
): SectionKpi[] => [
  ...countKpis(t, input.trendState, input.trend),
  visibilityKpi(t, input.boardState, input.board),
];

/**
 * The two days the counts compare: the newest comparable one and, picked as
 * `serpWeekOverWeek` picks it, the newest comparable one at least seven days
 * earlier, which may be much older than a week.
 */
export function serpComparedDays(trend: readonly SerpTrendPoint[]) {
  const basis = serpBasis(trend);
  if (!basis) return null;
  const weekBefore = shiftIsoDay(basis.asOf, -7);
  const baseline =
    trend
      .filter((point) => point.top10 !== null && point.date <= weekBefore)
      .map((point) => point.date)
      .sort()
      .at(-1) ?? null;
  return { ...basis, baseline };
}

export function serpBasisLine(
  t: Translate,
  state: SectionState,
  trend: readonly SerpTrendPoint[],
) {
  const days = state === "ready" ? serpComparedDays(trend) : null;
  if (!days) return null;
  const named = {
    count: count(days.keywords),
    date: formatShortDay(days.asOf),
  };
  return days.baseline
    ? t(
        t_("basisCompared"),
        { ...named, baseline: formatShortDay(days.baseline) },
        days.keywords,
      )
    : t(t_("basis"), named, days.keywords);
}

/* ── Visibility against competitors ────────────────────────────────────── */

const LINE_COLORS: RhSeriesColor[] = ["blue", "orange", "grey"];

/**
 * The own domain and the two most visible competitors. The board counts a
 * keyword that was not measured on a day as not ranking, so only points of
 * days (or, in long windows, weeks) that measured nearly everything are drawn,
 * and a dropped day is dropped for every line.
 */
export function visibilityLines(
  board: CompetitorBoard | null,
  trend: readonly SerpTrendPoint[],
  window: Window,
) {
  const weekly = shouldDownsampleToWeeks(window.startDate, window.endDate);
  const empty = { weekly, series: [], dates: [], rows: [], dropped: false };
  const own = board?.series.find((series) => series.own);
  if (!board || !own || board.meta.lastMeasuredAt === null) return empty;

  const full = fullCount(trend);
  const byDate = new Map(trend.map((point) => [point.date, point]));
  const fullWeeks = new Set(
    trend
      .filter((point) => measuredEnough(point, full))
      .map((point) => weekStartIso(point.date)),
  );
  const comparable = (date: string) =>
    weekly
      ? fullWeeks.has(weekStartIso(date))
      : measuredEnough(byDate.get(date), full);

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
    points: participant.series.points
      .filter((point) => comparable(point.date))
      .map((point) => ({ date: point.date, value: point.visibility })),
  }));
  const dates = series[0]!.points.map((point) => point.date).sort();

  return {
    weekly,
    series: dates.length > 0 ? series : [],
    dates,
    dropped: own.points.some((point) => !comparable(point.date)),
    rows: [...dates].reverse().map((date) => ({
      date,
      values: series.map(
        (line) =>
          line.points.find((point) => point.date === date)?.value ?? null,
      ),
    })),
  };
}

export const formatVisibility = (value: number | null) =>
  value === null ? "—" : `${oneDecimal(value)} %`;

/* ── Winners and losers ────────────────────────────────────────────────── */

export const MOVER_ROWS = 4;

type MovedKeyword = TrackedKeywordDto & {
  change: number;
  position: number;
  previousPosition: number;
};

/* Entering or leaving the top 100 has no change and cannot be ranked. */
const moved = (keyword: TrackedKeywordDto): keyword is MovedKeyword =>
  keyword.active &&
  !keyword.pending &&
  keyword.change !== null &&
  keyword.position !== null &&
  keyword.previousPosition !== null;

export function serpMovers(
  t: Translate,
  keywords: readonly TrackedKeywordDto[],
  domain: string,
) {
  const rows = (list: MovedKeyword[]) =>
    list.slice(0, MOVER_ROWS).map((keyword) => ({
      id: keyword.id,
      keyword: keyword.keyword,
      secondary: [
        t(t_("movers.position"), {
          from: keyword.previousPosition,
          to: keyword.position,
        }),
        keyword.rankingUrl
          ? displayProjectRelativeUrl(keyword.rankingUrl, domain)
          : null,
      ]
        .filter(Boolean)
        .join(" · "),
      chip: formatCountDelta(keyword.change),
      tone: keyword.change > 0 ? ("ok" as const) : ("bad" as const),
    }));
  const candidates = keywords.filter(moved);

  return {
    winners: rows(
      candidates
        .filter((keyword) => keyword.change > 0)
        .sort((a, b) => b.change - a.change),
    ),
    losers: rows(
      candidates
        .filter((keyword) => keyword.change < 0)
        .sort((a, b) => a.change - b.change),
    ),
  };
}

/* ── "Weitere Kennzahlen" ──────────────────────────────────────────────── */

const EXTRA_KEYS = ["ranking", "avg", "pagesTop3", "volatility"];

/** A position difference in words: lower is better, so no sign. */
function positionChange(t: Translate, delta: number) {
  const rounded = Math.round(delta * 10) / 10;
  if (rounded === 0) return "±0";
  return t(t_(rounded < 0 ? "extras.better" : "extras.worse"), {
    value: oneDecimal(Math.abs(rounded)),
  });
}

/**
 * Four values of the former tiles that no other page shows. A change is only
 * written when there is one; the tiles' own dashes and arrows are not used.
 */
export function serpExtraRows(
  t: Translate,
  cards: readonly SerpKpiCard[],
  deltas: SerpComparisonDeltas,
) {
  const changes: Record<string, string | null> = {
    ranking:
      deltas.rankingCountDelta === null
        ? null
        : formatCountDelta(deltas.rankingCountDelta),
    avg:
      deltas.avgPositionDelta === null
        ? null
        : positionChange(t, deltas.avgPositionDelta),
  };

  return EXTRA_KEYS.flatMap((key) => {
    const card = cards.find((candidate) => candidate.key === key);
    if (!card) return [];
    const change = changes[key];
    return [
      {
        key,
        label: card.label,
        /* The tiles' averages carry a decimal point; this page writes a
           comma, like every other number on it. */
        value: card.value.replace(/^(\d+)\.(\d)$/, "$1,$2"),
        secondary:
          [change && t(t_("extras.versus"), { change }), card.caption]
            .filter(Boolean)
            .join(" · ") || undefined,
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
        label: SERP_FEATURE_LABELS[feature],
        value: count(features),
        secondary:
          share === null
            ? undefined
            : t(t_("featuresShare"), { share, n: count(measured) }, measured),
      };
    });
}
