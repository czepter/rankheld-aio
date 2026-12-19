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
import { serpWeekOverWeek, type SerpWeekKey } from "./overview-serp";
import { dailySeries, formatDayRange, formatShortDay } from "./rh-chart";
import { previousIsoWindow } from "./iso-day";
import type { KpiChart } from "./rh-types";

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

const SERP_KPIS: Array<{ key: SerpWeekKey; label: string }> = [
  { key: "top1", label: "Keywords Top 1" },
  { key: "top3", label: "Keywords Top 3" },
  { key: "top10", label: "Keywords Top 10" },
  { key: "pagesTop10", label: "Seiten in Top 10" },
];

export function serpTrackingKpis(
  trend: readonly SerpTrendPoint[],
): OverviewKpi[] {
  return SERP_KPIS.map(({ key, label }) => {
    const week = serpWeekOverWeek(trend, key);
    return {
      key,
      label,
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
export function comparedPeriods(window: {
  startDate: string;
  endDate: string;
}) {
  const before = previousIsoWindow(window.startDate, window.endDate);
  return `${formatDayRange(window.startDate, window.endDate)} gegenüber ${formatDayRange(before.startDate, before.endDate)}`;
}

export const OVERVIEW_LOAD_ERROR = "Konnte nicht geladen werden.";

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
  status: RequestStatus,
  trend: readonly SerpTrendPoint[],
): SerpCardState {
  const without = (notice: string, offerKeywords = false) => ({
    subtitle: "Gegenüber letzter Woche",
    kpis: [],
    notice,
    offerKeywords,
  });

  if (status === "error") return without(OVERVIEW_LOAD_ERROR);

  const basis = serpBasis(trend);
  if (basis) {
    const noun = basis.keywords === 1 ? "Keyword" : "Keywords";
    const days = basis.baselineDate
      ? `Stand ${formatShortDay(basis.asOf)} gegenüber ${formatShortDay(basis.baselineDate)}`
      : `Stand ${formatShortDay(basis.asOf)}`;
    return {
      subtitle: `${basis.keywords.toLocaleString("de-DE")} ${noun}, ${days}`,
      kpis: serpTrackingKpis(trend),
      notice: null,
      offerKeywords: false,
    };
  }

  return status === "success"
    ? without("Keine vergleichbaren Messungen.", true)
    : without("Lädt …");
}

export type OnpageOverview = {
  trend: Array<{ date: string; pagesLive?: number | null }>;
  summary: {
    pagesLive: number;
    pagesPending: number;
    pagesUnreachable: number;
    httpErrors: number;
    cwvGoodPct: number | null;
    sitemapCoveragePct: number | null;
  } | null;
  deltas: Partial<Record<string, number | null>>;
  measuredOn: string | null;
};

/**
 * There is no crawl entity: the nightly rollup is compared with the oldest
 * rollup day of the window. Null when only one day (or a live snapshot) exists,
 * because a day compared with itself would read as "nothing changed".
 */
export function onpageBaselineDate(onpage: OnpageOverview): string | null {
  if (Object.keys(onpage.deltas).length === 0) return null;
  const first = onpage.trend.find(
    (point) => typeof point.pagesLive === "number",
  );
  return first && first.date !== onpage.measuredOn ? first.date : null;
}

/**
 * Before the first rollup the server computes a snapshot on the fly, which for
 * a property without any page is a row of zeros. That is "nothing yet", not
 * four measurements.
 */
const knowsPages = (summary: NonNullable<OnpageOverview["summary"]>) =>
  summary.pagesLive + summary.pagesPending + summary.pagesUnreachable > 0 ||
  summary.httpErrors > 0 ||
  summary.cwvGoodPct !== null ||
  summary.sitemapCoveragePct !== null;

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
      label: "Seiten live",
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
      label: "HTTP-Fehler",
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
      label: "CWV gut",
      ...percent("cwvGoodPct"),
      meter: summary.cwvGoodPct,
    },
    {
      key: "sitemapCoveragePct",
      label: "Sitemap-Abdeckung",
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
    return { subtitle: undefined, kpis: [], notice: OVERVIEW_LOAD_ERROR };
  }

  const kpis = onpageKpis(t, onpage);
  if (kpis.length === 0) {
    return {
      subtitle: undefined,
      kpis,
      notice: "Keine Seiten erfasst.",
    };
  }

  const baseline = onpageBaselineDate(onpage);
  const measured = onpage.measuredOn
    ? `Stand ${formatShortDay(onpage.measuredOn)}`
    : "Noch kein Stand";

  return {
    subtitle: baseline
      ? `${measured} gegenüber ${formatShortDay(baseline)}`
      : measured,
    kpis,
    notice: null,
  };
}
