/** What the Search Console overview shows, derived from its requests. */
import type {
  ProjectOverviewData,
  ProjectPageListItem,
  QueryRow,
} from "~/composables/useProjectData";
import { shiftIsoDay } from "./iso-day";
import { searchConsoleKpis } from "./overview-kpis";
import { displayProjectRelativeUrl } from "./prototype-format";
import { deltaTone, formatCountDelta, type DeltaTranslate } from "./rh-delta";
import { dailySeries, formatAxisDay } from "./rh-chart";
import {
  blankKpi,
  stateText,
  type SectionKpi,
  type SectionState,
} from "./section-state";

export type QueryInsights = {
  positionBuckets: {
    bucket: string;
    queries: number;
    clicks: number;
    impressions: number;
  }[];
  totalQueries: number;
  opportunities: {
    id: string | null;
    query: string;
    clicks: number;
    impressions: number;
    ctr: number;
    position: number;
    bucketCtr: number;
  }[];
  scannedFrom: string;
};

export const EMPTY_PERIOD = "Keine Daten.";

export const TOP10_INFO =
  "An mindestens einem Tag im Zeitraum auf Position 10 oder besser.";

type Window = { startDate: string; endDate: string };

const count = (value: number) => value.toLocaleString("de-DE");

const clicksText = (value: number) =>
  `${count(value)} ${value === 1 ? "Klick" : "Klicks"}`;

const position = (value: number | null) =>
  value === null
    ? "—"
    : value.toLocaleString("de-DE", {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      });

/* ── KPI strip ─────────────────────────────────────────────────────────── */

const STRIP = [
  { key: "clicks", label: "Klicks" },
  { key: "impressions", label: "Impressionen" },
  { key: "ctr", label: "CTR" },
  { key: "position", label: "Ø Position" },
  { key: "queriesTop10", label: "Suchanfragen in den Top 10" },
];

const info = (key: string) => (key === "queriesTop10" ? TOP10_INFO : undefined);

/**
 * The server subtracts the comparison window's counts from the current ones.
 * With an empty comparison window that "change" is the whole current value,
 * so it only counts when the window had impressions.
 */
const hasComparison = (overview: ProjectOverviewData) =>
  overview.impressionsDeltaPercent !== null;

const countChange = (overview: ProjectOverviewData, delta: number) =>
  hasComparison(overview) ? formatCountDelta(delta) : null;

type TrendPoint = ProjectOverviewData["trend"][number];

/** One entry per day of the window; a day without a value is a gap. */
export function sparkline(
  trend: readonly TrendPoint[],
  window: Window,
  value: (point: TrendPoint) => number | null,
) {
  return dailySeries(trend, window, value);
}

const SPARKS: Record<string, (point: TrendPoint) => number | null> = {
  clicks: (point) => point.clicks,
  impressions: (point) => point.impressions,
  /* No impressions, no click rate; position 0 means unknown. */
  ctr: (point) => (point.impressions > 0 ? point.ctr : null),
  position: (point) => (point.position > 0 ? point.position : null),
  queriesTop10: (point) => point.keywordsTop10,
};

export function searchConsoleStrip(
  t: DeltaTranslate,
  state: SectionState,
  overview: ProjectOverviewData | null,
  window: Window,
): SectionKpi[] {
  const without = (note: string) =>
    STRIP.map(({ key, label }) => blankKpi(key, label, note, info(key)));

  if (state !== "ready" || !overview) {
    return without(stateText(state === "failed" ? "failed" : "loading"));
  }
  if (overview.trend.length === 0) return without(EMPTY_PERIOD);

  const top10: SectionKpi = {
    key: "queriesTop10",
    label: "Suchanfragen in den Top 10",
    value: count(overview.keywordsTop10Total),
    change: countChange(overview, overview.keywordsTop10Delta),
    tone: hasComparison(overview)
      ? deltaTone(overview.keywordsTop10Delta, { digits: 0 })
      : "neutral",
    info: TOP10_INFO,
  };

  return [...searchConsoleKpis(t, overview), top10].map((kpi) => ({
    ...kpi,
    /* Without a position now there is nothing a change could describe. */
    ...(kpi.key === "position" && !(overview.avgPosition > 0)
      ? { change: null, tone: "neutral" as const }
      : {}),
    spark: sparkline(overview.trend, window, SPARKS[kpi.key]!),
    sparkInverted: kpi.key === "position",
  }));
}

/* ── Further counts: a second, compact strip ───────────────────────────── */

const BEST_DAY_HINT = "An mindestens einem Tag im Zeitraum.";

const EXTRA_SPARKS: Record<string, (point: TrendPoint) => number | null> = {
  keywordsTop1: (point) => point.keywordsTop1,
  keywordsTop3: (point) => point.keywordsTop3,
  pagesTop10: (point) => point.pagesTop10,
  newKeywords: (point) => point.newKeywords,
  newPages: (point) => point.newPages,
};

/** The counts, each with its total and the server's subtraction. */
const extraCounts = (overview: ProjectOverviewData) => [
  {
    key: "keywords",
    label: "Keywords gesamt",
    total: overview.keywordsTotal,
    delta: overview.keywordsDelta,
    hint: null,
  },
  {
    key: "keywordsTop1",
    label: "Keywords Top 1",
    total: overview.keywordsTop1Total,
    delta: overview.keywordsTop1Delta,
    hint: BEST_DAY_HINT,
  },
  {
    key: "keywordsTop3",
    label: "Keywords Top 3",
    total: overview.keywordsTop3Total,
    delta: overview.keywordsTop3Delta,
    hint: BEST_DAY_HINT,
  },
  {
    key: "pages",
    label: "Seiten gesamt",
    total: overview.pagesTotal,
    delta: overview.pagesDelta,
    hint: null,
  },
  {
    key: "pagesTop10",
    label: "Seiten Top 10",
    total: overview.pagesTop10Total,
    delta: overview.pagesTop10Delta,
    hint: BEST_DAY_HINT,
  },
  {
    key: "newKeywords",
    label: "Neue Keywords",
    total: overview.newKeywordsTotal,
    delta: overview.newKeywordsDelta,
    hint: null,
  },
  {
    key: "newPages",
    label: "Neue Seiten",
    total: overview.newPagesTotal,
    delta: overview.newPagesDelta,
    hint: null,
  },
];

/** Counts no other page shows. Empty when the period holds no data at all. */
export function extraKpis(
  overview: ProjectOverviewData,
  window: Window,
): SectionKpi[] {
  const counts = extraCounts(overview);
  if (overview.trend.length === 0 && counts.every((row) => row.total === 0)) {
    return [];
  }

  return counts.map(({ key, label, total, delta, hint }) => ({
    key,
    label,
    value: count(total),
    change: countChange(overview, delta),
    tone: hasComparison(overview)
      ? deltaTone(delta, { digits: 0 })
      : ("neutral" as const),
    info: hint ?? undefined,
    /* The totals have no series by day. */
    spark: EXTRA_SPARKS[key]
      ? sparkline(overview.trend, window, EXTRA_SPARKS[key])
      : undefined,
  }));
}

/* ── Clicks per day and per position ───────────────────────────────────── */

export function clicksPerDay(trend: readonly TrendPoint[], window: Window) {
  return sparkline(trend, window, SPARKS.clicks!).map((value, index) => ({
    date: shiftIsoDay(window.startDate, index),
    value,
  }));
}

const BUCKET_LABELS: Record<string, string> = {
  top3: "1–3",
  top4to10: "4–10",
  top11to20: "11–20",
  top21to50: "21–50",
  top51plus: "über 50",
};

/** A position step by its bounds, as the server counts them (inclusive). */
const POSITION_BANDS: Record<string, readonly [number, number]> = {
  top3: [0, 3],
  top4to10: [3, 10],
  top11to20: [10, 20],
  top21to50: [20, 50],
  top51plus: [50, Infinity],
};

export const LOSSES_VIEW = "losses";

/** What a `?view=` value of the query list stands for, or null. */
export function queryView(value: unknown) {
  if (value === LOSSES_VIEW) {
    return {
      key: LOSSES_VIEW,
      label: "Größte Rückgänge",
      matches: (row: QueryRow) =>
        !row.isSynthetic &&
        typeof row.change === "number" &&
        row.change < 0 &&
        row.clicks > 0,
      /** The worst decline first, as the overview lists them. */
      sort: (a: QueryRow, b: QueryRow) =>
        (a.change ?? 0) - (b.change ?? 0) || b.clicks - a.clicks,
    };
  }
  const band = typeof value === "string" ? POSITION_BANDS[value] : undefined;
  if (!band) return null;
  return {
    key: value as string,
    label: `Position ${BUCKET_LABELS[value as string]}`,
    matches: (row: QueryRow) =>
      row.position !== null &&
      row.position > band[0] &&
      row.position <= band[1],
    sort: undefined,
  };
}

export function positionBars(buckets: QueryInsights["positionBuckets"]) {
  return buckets.map((bucket) => {
    const label = BUCKET_LABELS[bucket.bucket] ?? bucket.bucket;
    return {
      key: bucket.bucket,
      label,
      text: `Position ${label}: ${clicksText(bucket.clicks)}`,
      values: [bucket.clicks],
    };
  });
}

/* ── Top pages ─────────────────────────────────────────────────────────── */

export const TOP_PAGE_ROWS = 5;

export function topPageRows(
  pages: readonly ProjectPageListItem[],
  domain: string,
) {
  const top = pages
    .filter((page) => page.id && page.clicks > 0)
    .sort((a, b) => b.clicks - a.clicks)
    .slice(0, TOP_PAGE_ROWS);
  const first = top[0]?.clicks ?? 0;

  /* `page.change` is a position delta, not a click change, so it is not shown. */
  return top.map((page) => ({
    id: page.id,
    url: page.url,
    path: displayProjectRelativeUrl(page.url, domain),
    secondary: `Position ${position(page.position)}`,
    value: count(page.clicks),
    pct: (page.clicks / first) * 100,
  }));
}

/** "27. Nov." for the chart's summary. */
export const rangeLabel = (window: Window) =>
  `vom ${formatAxisDay(window.startDate)} bis ${formatAxisDay(window.endDate)}`;

/** Ends a sentence with one period; a date like "1. Dez." brings its own. */
export const fullStop = (sentence: string) =>
  sentence.endsWith(".") ? sentence : `${sentence}.`;
