/*
 * What the Search Performance overview shows, the same for Google, Bing and
 * both: the two KPI strips and the stacked clicks chart of the combined view.
 * Pure; the numbers come from one answer shape (`SearchPerformanceOverviewData`).
 */

import type {
  SearchPerformanceOverviewData,
  SearchPerformanceTrendPoint,
} from "~~/shared/types/search-performance";
import type { SearchPerformanceSource } from "~~/shared/utils/search-performance-sources";
import type { SectionKpi, SectionState } from "./section-state";
import {
  extraKpis,
  searchConsoleStrip,
  type StripOverview,
} from "./search-console-section";
import { searchConsoleKpis } from "./overview-kpis";
import { shiftIsoDay } from "./iso-day";
import { dailySeries, formatAxisDay } from "./rh-chart";
import { localeTag } from "~~/shared/utils/locale-tag";
import type { DeltaTranslate } from "~~/shared/utils/rh-delta";

type Window = { startDate: string; endDate: string };

/** The answer without the fields the Google overview does not carry. */
export type PerformanceOverview = Omit<
  SearchPerformanceOverviewData,
  "projectCuid" | "startDate" | "endDate" | "compare"
>;
type Field = keyof Omit<SearchPerformanceTrendPoint, "date">;

/** Tile key to the trend field that feeds its series. */
const WEEKLY_FIELD: Record<string, Field> = {
  position: "position",
  queriesTop10: "keywordsTop10",
  keywordsTop1: "keywordsTop1",
  keywordsTop3: "keywordsTop3",
  pagesTop10: "pagesTop10",
  newKeywords: "newKeywords",
  newPages: "newPages",
};

/**
 * Bing has these only weekly: the series is one point per whole week, so a
 * sparkline never shows a daily value nobody measured. Fewer than two weeks
 * draw no line.
 */
function weeklySpark(
  overview: PerformanceOverview,
  field: Field,
): Array<number | null> | undefined {
  const weeks = overview.trendWeekly ?? [];
  if (weeks.length < 2) return undefined;
  return weeks.map((point) =>
    field === "position" && !(point.position > 0) ? null : point[field],
  );
}

const usesWeeks = (overview: PerformanceOverview) =>
  overview.source === "bing" || overview.source === "all";

const withWeeks = (
  kpis: SectionKpi[],
  overview: PerformanceOverview,
): SectionKpi[] =>
  usesWeeks(overview)
    ? kpis.map((kpi) => {
        const field = WEEKLY_FIELD[kpi.key];
        return field ? { ...kpi, spark: weeklySpark(overview, field) } : kpi;
      })
    : kpis;

const asStrip = (overview: PerformanceOverview) =>
  overview as unknown as StripOverview;

/** The first strip: clicks, impressions, click rate, position, top 10. */
export function performanceStrip(
  t: DeltaTranslate,
  state: SectionState,
  overview: PerformanceOverview | null,
  window: Window,
  locale: string,
): SectionKpi[] {
  const kpis = searchConsoleStrip(
    t,
    state,
    overview ? asStrip(overview) : null,
    window,
    locale,
  );
  return overview && state === "ready" ? withWeeks(kpis, overview) : kpis;
}

/** The second strip: keyword and page counts. */
export function performanceExtras(
  t: DeltaTranslate,
  overview: PerformanceOverview,
  window: Window,
  locale: string,
): SectionKpi[] {
  return withWeeks(extraKpis(t, asStrip(overview), window, locale), overview);
}

/**
 * The four tiles of the project overview card. With Bing in the figures the
 * position series is weekly, like on the page.
 */
export function performanceCardKpis(
  t: DeltaTranslate,
  overview: PerformanceOverview,
  window: Window,
  locale = "de",
) {
  const kpis = searchConsoleKpis(
    t,
    overview,
    { trend: overview.trend, window },
    locale,
  );
  return usesWeeks(overview)
    ? kpis.map((kpi) =>
        kpi.key === "position"
          ? { ...kpi, spark: weeklySpark(overview, "position") }
          : kpi,
      )
    : kpis;
}

/* ------------------------------------------------------------ stacked clicks */

export type StackedDay = {
  key: string;
  label: string;
  text: string;
  values: number[];
};

/**
 * One stack per day of the window, Google below and Bing above. A day without
 * a point on either side counts 0 there: both sources are daily totals.
 */
export function stackedClicks(
  overview: PerformanceOverview,
  window: Window,
  locale: string,
  names: { google: string; bing: string },
): StackedDay[] {
  const split = overview.trendBySource;
  if (!split) return [];
  const tag = localeTag(locale);
  const series = (points: readonly SearchPerformanceTrendPoint[]) =>
    dailySeries(points, window, (point) => point.clicks);
  const google = series(split.google);
  const bing = series(split.bing);
  return google.map((value, index) => {
    const day = shiftIsoDay(window.startDate, index);
    const g = value ?? 0;
    const b = bing[index] ?? 0;
    return {
      key: day,
      label: formatAxisDay(day, locale),
      text: `${formatAxisDay(day, locale)}: ${names.google} ${g.toLocaleString(tag)}, ${names.bing} ${b.toLocaleString(tag)}`,
      values: [g, b],
    };
  });
}

/* ------------------------------------------------------------------ source */

/**
 * The source the page draws. A failed Bing request and a Google fallback of
 * the server both read as Google; while the answer is loading the chosen
 * source keeps its layout.
 */
export function effectiveSource(input: {
  requested: SearchPerformanceSource;
  answer: PerformanceOverview | null;
  failed: boolean;
}): SearchPerformanceSource {
  if (input.requested === "google" || input.failed) return "google";
  if (input.answer?.source === "google") return "google";
  return input.requested;
}

/** The i18n key of the line that says why Bing figures are missing, or null. */
export function performanceNoticeKey(input: {
  requested: SearchPerformanceSource;
  failed: boolean;
  answer: PerformanceOverview | null;
}): string | null {
  if (input.requested === "google") return null;
  if (input.failed) return "searchPerformance.bingFailed";
  const bing = input.answer?.bing;
  if (!bing) return null;
  if (bing.bingExcludedReason === "country_filter") {
    return "searchPerformance.bingFilterHidden";
  }
  return null;
}

/**
 * The source of the dashboard card. Google alone without a usable Bing site,
 * both with one, Bing alone while Search Console is not connected.
 */
export function cardSource(input: {
  bing: { connected: boolean; gate: string } | null | undefined;
  gscConnected: boolean;
}): "all" | "bing" | null {
  const bing = input.bing;
  if (!bing?.connected || bing.gate !== "ok") return null;
  return input.gscConnected ? "all" : "bing";
}

/** The Bing-inclusive answer for the card, or null to keep the Google figures. */
export function cardAnswer(input: {
  source: "all" | "bing" | null;
  answer: PerformanceOverview | null;
  failed: boolean;
}): PerformanceOverview | null {
  if (!input.source || !input.answer || input.failed) return null;
  return input.answer.source === "google" ? null : input.answer;
}
