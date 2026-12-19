/** What the Search Console overview shows, derived from its requests. */
import type {
  ProjectOverviewData,
  ProjectPageListItem,
  QueryRow,
} from "~/composables/useProjectData";
import { shiftIsoDay } from "./iso-day";
import { localeTag } from "~~/shared/utils/locale-tag";
import { searchConsoleKpis } from "./overview-kpis";
import { displayProjectRelativeUrl } from "./prototype-format";
import {
  deltaTone,
  formatCountDelta,
  type DeltaTranslate,
} from "~~/shared/utils/rh-delta";
import { dailySeries, formatAxisDay } from "./rh-chart";
import { blankKpi, type SectionKpi, type SectionState } from "./section-state";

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

type Window = { startDate: string; endDate: string };

/** The totals and the daily trend; the lists are not read here. */
export type StripOverview = Omit<
  ProjectOverviewData,
  "topQueries" | "topPages"
>;

const count = (value: number, locale: string) =>
  value.toLocaleString(localeTag(locale));

const position = (value: number | null, locale: string) =>
  value === null
    ? "—"
    : value.toLocaleString(localeTag(locale), {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      });

/* ── KPI strip ─────────────────────────────────────────────────────────── */

const STRIP = ["clicks", "impressions", "ctr", "position", "queriesTop10"];

/** The explanation behind a number, with the name of its button. */
const explained = (t: DeltaTranslate, label: string, info?: string) =>
  info ? { info, infoLabel: t("searchConsole.kpi.about", { label }) } : {};

/**
 * The server subtracts the comparison window's counts from the current ones.
 * With an empty comparison window that "change" is the whole current value,
 * so it only counts when the window had impressions.
 */
const hasComparison = (overview: StripOverview) =>
  overview.impressionsDeltaPercent !== null;

const countChange = (overview: StripOverview, delta: number, locale: string) =>
  hasComparison(overview) ? formatCountDelta(delta, locale) : null;

type TrendPoint = StripOverview["trend"][number];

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
  overview: StripOverview | null,
  window: Window,
  locale = "de",
): SectionKpi[] {
  const label = (key: string) => t(`searchConsole.kpi.${key}`, {});
  const top10Info = t("searchConsole.kpi.queriesTop10Info", {});
  const without = (note: string) =>
    STRIP.map((key) => ({
      ...blankKpi(key, label(key), note),
      ...explained(
        t,
        label(key),
        key === "queriesTop10" ? top10Info : undefined,
      ),
    }));

  if (state !== "ready" || !overview) {
    return without(
      t(
        state === "failed"
          ? "searchConsole.loadFailed"
          : "searchConsole.loading",
        {},
      ),
    );
  }
  if (overview.trend.length === 0) {
    return without(t("searchConsole.noData", {}));
  }

  const top10: SectionKpi = {
    key: "queriesTop10",
    label: label("queriesTop10"),
    value: count(overview.keywordsTop10Total, locale),
    change: countChange(overview, overview.keywordsTop10Delta, locale),
    tone: hasComparison(overview)
      ? deltaTone(overview.keywordsTop10Delta, { digits: 0 })
      : "neutral",
    ...explained(t, label("queriesTop10"), top10Info),
  };

  return [...searchConsoleKpis(t, overview, undefined, locale), top10].map(
    (kpi) => ({
      ...kpi,
      /* Without a position now there is nothing a change could describe. */
      ...(kpi.key === "position" && !(overview.avgPosition > 0)
        ? { change: null, tone: "neutral" as const }
        : {}),
      spark: sparkline(overview.trend, window, SPARKS[kpi.key]!),
      sparkInverted: kpi.key === "position",
    }),
  );
}

/* ── Further counts: a second, compact strip ───────────────────────────── */

const EXTRA_SPARKS: Record<string, (point: TrendPoint) => number | null> = {
  keywordsTop1: (point) => point.keywordsTop1,
  keywordsTop3: (point) => point.keywordsTop3,
  pagesTop10: (point) => point.pagesTop10,
  newKeywords: (point) => point.newKeywords,
  newPages: (point) => point.newPages,
};

/** The counts, each with its total and the server's subtraction. */
const extraCounts = (overview: StripOverview) => [
  {
    key: "keywords",
    total: overview.keywordsTotal,
    delta: overview.keywordsDelta,
    bestDay: false,
  },
  {
    key: "keywordsTop1",
    total: overview.keywordsTop1Total,
    delta: overview.keywordsTop1Delta,
    bestDay: true,
  },
  {
    key: "keywordsTop3",
    total: overview.keywordsTop3Total,
    delta: overview.keywordsTop3Delta,
    bestDay: true,
  },
  {
    key: "pages",
    total: overview.pagesTotal,
    delta: overview.pagesDelta,
    bestDay: false,
  },
  {
    key: "pagesTop10",
    total: overview.pagesTop10Total,
    delta: overview.pagesTop10Delta,
    bestDay: true,
  },
  {
    key: "newKeywords",
    total: overview.newKeywordsTotal,
    delta: overview.newKeywordsDelta,
    bestDay: false,
  },
  {
    key: "newPages",
    total: overview.newPagesTotal,
    delta: overview.newPagesDelta,
    bestDay: false,
  },
];

/** Counts no other page shows. Empty when the period holds no data at all. */
export function extraKpis(
  t: DeltaTranslate,
  overview: StripOverview,
  window: Window,
  locale = "de",
): SectionKpi[] {
  const counts = extraCounts(overview);
  if (overview.trend.length === 0 && counts.every((row) => row.total === 0)) {
    return [];
  }

  return counts.map(({ key, total, delta, bestDay }) => {
    const label = t(`searchConsole.kpi.${key}`, {});
    return {
      key,
      label,
      value: count(total, locale),
      change: countChange(overview, delta, locale),
      tone: hasComparison(overview)
        ? deltaTone(delta, { digits: 0 })
        : ("neutral" as const),
      ...explained(
        t,
        label,
        bestDay ? t("searchConsole.kpi.bestDayInfo", {}) : undefined,
      ),
      /* The totals have no series by day. */
      spark: EXTRA_SPARKS[key]
        ? sparkline(overview.trend, window, EXTRA_SPARKS[key])
        : undefined,
    };
  });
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
export function queryView(value: unknown, t: DeltaTranslate) {
  if (value === LOSSES_VIEW) {
    return {
      key: LOSSES_VIEW,
      label: t("searchConsole.changes.lostLargest", {}),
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
    label: t("searchConsole.positionOf", {
      position:
        value === "top51plus"
          ? t("searchConsole.over50", {})
          : BUCKET_LABELS[value as string],
    }),
    matches: (row: QueryRow) =>
      row.position !== null &&
      row.position > band[0] &&
      row.position <= band[1],
    sort: undefined,
  };
}

export function positionBars(
  t: DeltaTranslate,
  buckets: QueryInsights["positionBuckets"],
  locale = "de",
) {
  return buckets.map((bucket) => {
    /* The bounds read the same in every language; the open end has a word. */
    const label =
      bucket.bucket === "top51plus"
        ? t("searchConsole.over50", {})
        : (BUCKET_LABELS[bucket.bucket] ?? bucket.bucket);
    return {
      key: bucket.bucket,
      label,
      text: t(
        "searchConsole.positionClicks",
        { band: label, clicks: count(bucket.clicks, locale) },
        bucket.clicks,
      ),
      values: [bucket.clicks],
    };
  });
}

/* ── Top pages ─────────────────────────────────────────────────────────── */

export const TOP_PAGE_ROWS = 5;

export function topPageRows(
  pages: readonly ProjectPageListItem[],
  domain: string,
  t: DeltaTranslate,
  locale = "de",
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
    secondary: t("searchConsole.positionOf", {
      position: position(page.position, locale),
    }),
    value: count(page.clicks, locale),
    pct: (page.clicks / first) * 100,
  }));
}

/** "27. Nov." for the chart's summary. */
export const rangeLabel = (window: Window) =>
  `vom ${formatAxisDay(window.startDate)} bis ${formatAxisDay(window.endDate)}`;

/** Ends a sentence with one period; a date like "1. Dez." brings its own. */
export const fullStop = (sentence: string) =>
  sentence.endsWith(".") ? sentence : `${sentence}.`;
