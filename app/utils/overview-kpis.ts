import type { SerpTrendPoint } from "~~/shared/types/serp-rankings";
import type { ProjectOverviewData } from "~/composables/useProjectData";
import {
  deltaTone,
  formatCountDelta,
  formatPercentDelta,
  formatPointDelta,
  formatPositionDelta,
  type DeltaTone,
  type DeltaTranslate,
} from "~~/shared/utils/rh-delta";
import { localeTag } from "~~/shared/utils/locale-tag";
import {
  knowsPages,
  onpageBaselineDate,
  type OnpageOverview,
} from "~~/shared/utils/onpage-figures";
import { serpWeekOverWeek, type SerpWeekKey } from "./overview-serp";
import { dailySeries, formatDayRange, formatShortDay } from "./rh-chart";
import { previousIsoWindow } from "./iso-day";
import type { KpiChart } from "./rh-types";

export { onpageBaselineDate, type OnpageOverview };

type DayWindow = { startDate: string; endDate: string };

/** The numbers of the three source cards, ready for `RhKpi`. */
export type OverviewKpi = KpiChart & {
  key: string;
  label: string;
  value: string;
  unit?: string;
  change: string | null;
  tone: DeltaTone;
};

const decimal = (value: number, digits: number, locale = "de") =>
  new Intl.NumberFormat(localeTag(locale), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);

const whole = (value: number, locale = "de") => decimal(value, 0, locale);

/** At most one decimal, none for a whole number: "71", "94,5". */
const share = (value: number) =>
  new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 }).format(value);

/** A change line, left out entirely when there is nothing to compare with. */
const change = (
  delta: number | null | undefined,
  format: (value: number) => string,
  tone: DeltaTone,
) =>
  typeof delta === "number"
    ? { change: format(delta), tone }
    : { change: null, tone: "neutral" as const };

type GscTotals = Pick<
  ProjectOverviewData,
  | "totalClicks"
  | "totalImpressions"
  | "avgCtr"
  | "avgPosition"
  | "clicksDeltaPercent"
  | "impressionsDeltaPercent"
  | "ctrDeltaPoints"
  | "positionDelta"
>;

type GscDay = ProjectOverviewData["trend"][number];

/** The daily value behind each tile; no impressions means no click rate. */
const GSC_SPARKS: Record<string, (point: GscDay) => number | null> = {
  clicks: (point) => point.clicks,
  impressions: (point) => point.impressions,
  ctr: (point) => (point.impressions > 0 ? point.ctr : null),
  position: (point) => (point.position > 0 ? point.position : null),
};

/**
 * With `daily` the tiles carry a sparkline of the window, one entry per day;
 * without it they stay plain.
 */
export function searchConsoleKpis(
  t: DeltaTranslate,
  overview: GscTotals,
  daily?: { trend: readonly GscDay[]; window: DayWindow },
  locale = "de",
): OverviewKpi[] {
  const percentChange = (value: number) => formatPercentDelta(value, locale);
  const millions = overview.totalImpressions >= 1_000_000;

  const kpis: OverviewKpi[] = [
    {
      key: "clicks",
      label: t("searchConsole.kpi.clicks", {}),
      value: whole(overview.totalClicks, locale),
      ...change(
        overview.clicksDeltaPercent,
        percentChange,
        deltaTone(overview.clicksDeltaPercent, { digits: 1 }),
      ),
    },
    {
      key: "impressions",
      label: t("searchConsole.kpi.impressions", {}),
      value: millions
        ? decimal(overview.totalImpressions / 1_000_000, 2, locale)
        : whole(overview.totalImpressions, locale),
      unit: millions ? t("searchConsole.kpi.millions", {}) : undefined,
      ...change(
        overview.impressionsDeltaPercent,
        percentChange,
        deltaTone(overview.impressionsDeltaPercent, { digits: 1 }),
      ),
    },
    {
      key: "ctr",
      label: t("searchConsole.kpi.ctr", {}),
      value: decimal(overview.avgCtr * 100, 2, locale),
      unit: "%",
      ...change(
        overview.ctrDeltaPoints,
        (value) => formatPointDelta(t, value, locale),
        deltaTone(overview.ctrDeltaPoints),
      ),
    },
    {
      key: "position",
      label: t("searchConsole.kpi.position", {}),
      value:
        overview.avgPosition > 0
          ? decimal(overview.avgPosition, 1, locale)
          : "—",
      ...change(
        overview.positionDelta,
        (value) => formatPositionDelta(t, value, locale),
        deltaTone(overview.positionDelta, { lowerIsBetter: true, digits: 1 }),
      ),
    },
  ];

  if (!daily) return kpis;
  return kpis.map((kpi) => ({
    ...kpi,
    spark: dailySeries(daily.trend, daily.window, GSC_SPARKS[kpi.key]!),
    sparkInverted: kpi.key === "position",
  }));
}

/* The labels are i18n keys, worded as on the SERP overview. */
const SERP_KPIS: Array<{ key: SerpWeekKey; label: string }> = [
  { key: "top1", label: "serp.overview.kpi.top1" },
  { key: "top3", label: "overview.serp.top3" },
  { key: "top10", label: "overview.serp.top10" },
  { key: "pagesTop10", label: "serp.overview.kpi.pagesTop10" },
];

export function serpTrackingKpis(
  t: DeltaTranslate,
  trend: readonly SerpTrendPoint[],
): OverviewKpi[] {
  return SERP_KPIS.map(({ key, label }) => {
    const week = serpWeekOverWeek(trend, key);
    return {
      key,
      label: t(label, {}),
      /* A gap day stays a gap: its count is not comparable. */
      spark: dailySeries(trend, null, (point) => point[key]),
      value: week.value === null ? "—" : whole(week.value),
      ...change(
        week.delta,
        (value) => formatCountDelta(value),
        deltaTone(week.delta, { digits: 0 }),
      ),
    };
  });
}

/**
 * What the SERP numbers rest on: the newest comparable day and how many
 * keywords were measured on it. Null while no day is comparable.
 */
export function serpBasis(trend: readonly SerpTrendPoint[]) {
  const { asOf, baselineDate } = serpWeekOverWeek(trend, "top10");
  const point = trend.find((candidate) => candidate.date === asOf);
  return point
    ? { asOf: point.date, baselineDate, keywords: point.trackedCount }
    : null;
}

/**
 * "11.11.–08.12. gegenüber 14.10.–10.11.": the period shown and the equal
 * period right before it that the changes are measured against.
 */
export function comparedPeriods(
  t: DeltaTranslate,
  window: { startDate: string; endDate: string },
) {
  const before = previousIsoWindow(window.startDate, window.endDate);
  return t("overview.compared", {
    current: formatDayRange(window.startDate, window.endDate),
    before: formatDayRange(before.startDate, before.endDate),
  });
}

/** The i18n key of "Konnte nicht geladen werden." on every overview card. */
export const OVERVIEW_LOAD_ERROR = "searchConsole.loadFailed";

/** "Stand 08.12.", with the day it is compared against when there is one. */
const asOf = (t: DeltaTranslate, date: string, baseline: string | null) =>
  baseline
    ? t("overview.asOfCompared", {
        date: formatShortDay(date),
        baseline: formatShortDay(baseline),
      })
    : t("overview.asOf", { date: formatShortDay(date) });

export type RequestStatus = "idle" | "pending" | "success" | "error";

export type SerpCardState = {
  subtitle: string;
  kpis: OverviewKpi[];
  /** Shown instead of the numbers. */
  notice: string | null;
  /** Only an answered, empty request is a reason to point at the keywords. */
  offerKeywords: boolean;
};

/**
 * The SERP card. The trend defaults to empty, so "no measurements" may only be
 * said once the request has answered: a failed or running one says so.
 */
export function serpCardState(
  t: DeltaTranslate,
  status: RequestStatus,
  trend: readonly SerpTrendPoint[],
): SerpCardState {
  const without = (notice: string, offerKeywords = false) => ({
    subtitle: t("overview.serp.sinceLastWeek", {}),
    kpis: [],
    notice: t(notice, {}),
    offerKeywords,
  });

  if (status === "error") return without(OVERVIEW_LOAD_ERROR);

  const basis = serpBasis(trend);
  if (basis) {
    /* The count keeps its German number format (RANKH-146). */
    const keywords = t(
      "overview.serp.keywords",
      { n: basis.keywords.toLocaleString("de-DE") },
      basis.keywords,
    );
    return {
      subtitle: `${keywords}, ${asOf(t, basis.asOf, basis.baselineDate)}`,
      kpis: serpTrackingKpis(t, trend),
      notice: null,
      offerKeywords: false,
    };
  }

  return status === "success"
    ? without("overview.serp.noComparable", true)
    : without("searchConsole.loading");
}

export function onpageKpis(
  t: DeltaTranslate,
  onpage: OnpageOverview,
): OverviewKpi[] {
  const { summary } = onpage;
  if (!summary || !knowsPages(summary)) return [];

  const comparable = onpageBaselineDate(onpage) !== null;
  const delta = (key: string) =>
    comparable ? (onpage.deltas[key] ?? null) : null;
  /* A share that is unknown today has no change either. */
  const percent = (key: "cwvGoodPct" | "sitemapCoveragePct") => {
    const value = summary[key];
    const points = value === null ? null : delta(key);
    return {
      value: value === null ? "—" : share(value),
      unit: value === null ? undefined : "%",
      ...change(
        points,
        (delta) => formatPointDelta(t, delta),
        deltaTone(points),
      ),
    };
  };

  return [
    {
      key: "pagesLive",
      label: t("overview.onpage.pagesLive", {}),
      value: whole(summary.pagesLive),
      /* More or fewer pages is neither good nor bad by itself. */
      ...change(
        delta("pagesLive"),
        (value) => formatCountDelta(value),
        "neutral",
      ),
    },
    {
      key: "httpErrors",
      label: t("overview.onpage.httpErrors", {}),
      value: whole(summary.httpErrors),
      ...change(
        delta("httpErrors"),
        (value) => formatCountDelta(value),
        deltaTone(delta("httpErrors"), { lowerIsBetter: true, digits: 0 }),
      ),
    },
    /* No "mobil": the device profile of the CWV runs is not known here. */
    {
      key: "cwvGoodPct",
      label: t("overview.onpage.cwvGood", {}),
      ...percent("cwvGoodPct"),
      meter: summary.cwvGoodPct,
    },
    {
      key: "sitemapCoveragePct",
      label: t("overview.onpage.sitemapCoverage", {}),
      ...percent("sitemapCoveragePct"),
      meter: summary.sitemapCoveragePct,
    },
  ];
}

/** The OnPage card; a failed request claims neither a day nor "no pages". */
export function onpageCardState(
  t: DeltaTranslate,
  onpage: OnpageOverview,
  failed: boolean,
) {
  if (failed) {
    return {
      subtitle: undefined,
      kpis: [],
      notice: t(OVERVIEW_LOAD_ERROR, {}),
    };
  }

  const kpis = onpageKpis(t, onpage);
  if (kpis.length === 0) {
    return {
      subtitle: undefined,
      kpis,
      notice: t("overview.onpage.noPages", {}),
    };
  }

  const baseline = onpageBaselineDate(onpage);
  const measured = onpage.measuredOn
    ? asOf(t, onpage.measuredOn, baseline)
    : baseline
      ? t("overview.compared", {
          current: t("overview.onpage.notMeasured", {}),
          before: formatShortDay(baseline),
        })
      : t("overview.onpage.notMeasured", {});

  return {
    subtitle: measured,
    kpis,
    notice: null,
  };
}
