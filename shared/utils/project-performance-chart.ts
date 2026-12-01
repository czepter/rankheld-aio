export const PROJECT_PERFORMANCE_SELECTED_METRICS_PROPERTY_KEY =
  "project.performance.selectedMetrics";
export const PROJECT_PERFORMANCE_CHART_SCALE_PROPERTY_KEY =
  "project.performance.chartScale";
export const PROJECT_PERFORMANCE_TREND_LINE_PROPERTY_KEY =
  "project.performance.trendLine";
export const PROJECT_SEARCH_CONSOLE_SELECTED_METRICS_PROPERTY_KEY =
  "project.searchConsole.selectedMetrics";
export const PROJECT_SEARCH_CONSOLE_CHART_SCALE_PROPERTY_KEY =
  "project.searchConsole.chartScale";
export const PROJECT_SEARCH_CONSOLE_TREND_LINE_PROPERTY_KEY =
  "project.searchConsole.trendLine";
export const PROJECT_SERP_OVERVIEW_SELECTED_METRICS_PROPERTY_KEY =
  "project.serpOverview.selectedMetrics";
export const PROJECT_SERP_OVERVIEW_CHART_SCALE_PROPERTY_KEY =
  "project.serpOverview.chartScale";
export const PROJECT_SERP_OVERVIEW_TREND_LINE_PROPERTY_KEY =
  "project.serpOverview.trendLine";
export const PROJECT_ONPAGE_SELECTED_METRICS_PROPERTY_KEY =
  "project.onpage.selectedMetrics";
export const PROJECT_ONPAGE_CHART_SCALE_PROPERTY_KEY =
  "project.onpage.chartScale";
export const PROJECT_ONPAGE_TREND_LINE_PROPERTY_KEY =
  "project.onpage.trendLine";
export const PROJECT_PAGE_DETAIL_SELECTED_METRICS_PROPERTY_KEY =
  "project.pageDetail.selectedMetrics";
export const PROJECT_QUERY_DETAIL_SELECTED_METRICS_PROPERTY_KEY =
  "project.queryDetail.selectedMetrics";
export const PROJECT_SERP_KEYWORD_DETAIL_SELECTED_METRICS_PROPERTY_KEY =
  "project.serpKeywordDetail.selectedMetrics";
export const PROJECT_SERP_KEYWORD_DETAIL_CHART_SCALE_PROPERTY_KEY =
  "project.serpKeywordDetail.chartScale";

/**
 * How a metric collapses when days are grouped into weeks or months.
 *
 * The distinction that decides this: a STOCK is what was true on a day
 * (average it), a FLOW is what happened on a day (sum it), a STEP holds its
 * value until it changes (take the last one). Summing a stock claims 28
 * competitors where four stood on seven days; averaging a flow reports an
 * average day nobody asked about.
 *
 * `ctrRatio` and `impressionWeightedAvg` are not generic classes — each has
 * exactly one member, and both are named here rather than hidden as
 * exceptions in the grouper so that every metric declares its own rule.
 */
export type PerformanceMetricAggregation =
  "sum" | "avg" | "min" | "max" | "last" | "ctrRatio" | "impressionWeightedAvg";

/**
 * A band has no field of its own on PerformanceTrendPoint — it names two
 * metrics that supply its edges, and each of those brings its own bucket
 * rule. Discriminating on chartType is what keeps both mistakes unwritable:
 * a value metric without an aggregation rule, and a band without edges.
 */
export type PerformanceChartMetricDefinition =
  | {
      key: string;
      label: string;
      chartLabel: string;
      color: string;
      chartType: "line" | "bar";
      aggregation: PerformanceMetricAggregation;
      inverted?: boolean;
      domain?: { min: number; max: number };
    }
  | {
      key: string;
      label: string;
      chartLabel: string;
      color: string;
      chartType: "band";
      bandKeys: readonly [string, string];
      inverted?: boolean;
      domain?: { min: number; max: number };
    };

/*
 * A note on `sum` below: `queries`, `queriesTop1/3/10` and `rankingCount` are
 * stocks too and still declare `sum`, which inflates their weekly and monthly
 * buckets the same way. They drive the SERP boards, not this one, so they are
 * left alone here rather than changed as a side effect of a Search Console
 * feature — but they are the same defect.
 */
export const PERFORMANCE_CHART_METRICS = [
  {
    key: "clicks",
    label: "Klicks",
    chartLabel: "Klicks",
    color: "#4285f4",
    chartType: "line",
    aggregation: "sum",
  },
  {
    key: "impressions",
    label: "Impressionen",
    chartLabel: "Impressionen",
    color: "#673ab7",
    chartType: "line",
    aggregation: "sum",
  },
  {
    key: "ctr",
    label: "CTR",
    chartLabel: "CTR",
    color: "#00acc1",
    chartType: "line",
    aggregation: "ctrRatio",
  },
  {
    key: "position",
    label: "Ø Position",
    chartLabel: "Position",
    color: "#f29900",
    chartType: "line",
    aggregation: "impressionWeightedAvg",
    inverted: true,
  },
  {
    key: "queries",
    label: "Queries",
    chartLabel: "Queries",
    color: "#8e24aa",
    chartType: "line",
    aggregation: "sum",
  },
  {
    key: "queriesTop1",
    label: "Top 1",
    chartLabel: "Top 1",
    color: "#43a047",
    chartType: "line",
    aggregation: "sum",
  },
  {
    key: "queriesTop3",
    label: "Top 3",
    chartLabel: "Top 3",
    color: "#7cb342",
    chartType: "line",
    aggregation: "sum",
  },
  {
    key: "queriesTop10",
    label: "Top 10",
    chartLabel: "Top 10",
    color: "#c0ca33",
    chartType: "line",
    aggregation: "sum",
  },
  {
    key: "rankingCount",
    label: "Rankende Keywords",
    chartLabel: "Rankende Keywords",
    color: "#00897b",
    chartType: "line",
    aggregation: "sum",
  },
  {
    key: "keywordsTop1",
    label: "Keywords Top 1",
    chartLabel: "Keywords Top 1",
    color: "#34a853",
    chartType: "line",
    aggregation: "last",
  },
  {
    key: "keywordsTop3",
    label: "Keywords Top 3",
    chartLabel: "Keywords Top 3",
    color: "#1e8e3e",
    chartType: "line",
    aggregation: "last",
  },
  {
    key: "keywordsTop10",
    label: "Keywords Top 10",
    chartLabel: "Keywords Top 10",
    color: "#66bb6a",
    chartType: "line",
    aggregation: "last",
  },
  {
    key: "pagesTop3",
    label: "Seiten Top 3",
    chartLabel: "Seiten Top 3",
    color: "#d81b60",
    chartType: "line",
    aggregation: "last",
  },
  {
    key: "pagesTop10",
    label: "Seiten Top 10",
    chartLabel: "Seiten Top 10",
    color: "#e91e63",
    chartType: "line",
    aggregation: "last",
  },
  {
    key: "visibilityScore",
    label: "Sichtbarkeit",
    chartLabel: "Sichtbarkeit",
    color: "#5c6bc0",
    chartType: "line",
    aggregation: "avg",
  },
  {
    key: "newKeywords",
    label: "Neue Keywords",
    chartLabel: "Neue Keywords",
    color: "#fbbc04",
    chartType: "bar",
    aggregation: "sum",
  },
  {
    key: "newPages",
    label: "Neue Seiten",
    chartLabel: "Neue Seiten",
    color: "#ff7043",
    chartType: "bar",
    aggregation: "sum",
  },
  {
    key: "exactRank",
    label: "Exakter Rang",
    chartLabel: "Rang",
    color: "#0f9d8c",
    chartType: "line",
    aggregation: "avg",
    inverted: true,
    domain: { min: 1, max: 100 },
  },
  {
    key: "avgRankRolling",
    label: "Ø Rang (7 Tage)",
    chartLabel: "Ø Rang",
    color: "#26a69a",
    chartType: "line",
    aggregation: "avg",
    inverted: true,
    domain: { min: 1, max: 100 },
  },
  {
    key: "bestRankRolling",
    label: "Bester Rang (7 Tage)",
    chartLabel: "Bester Rang",
    color: "#9ccc65",
    chartType: "line",
    aggregation: "min",
    inverted: true,
    domain: { min: 1, max: 100 },
  },
  {
    key: "worstRankRolling",
    label: "Schlechtester Rang (7 Tage)",
    chartLabel: "Schlechtester Rang",
    color: "#ef5350",
    chartType: "line",
    aggregation: "max",
    inverted: true,
    domain: { min: 1, max: 100 },
  },
  {
    key: "rankRangeRolling",
    label: "Spannweite (7 Tage)",
    chartLabel: "Spannweite",
    color: "#ab47bc",
    chartType: "line",
    aggregation: "max",
  },
  {
    key: "competitorsPresent",
    label: "Wettbewerber auf SERP",
    chartLabel: "Wettbewerber",
    color: "#f4511e",
    chartType: "line",
    aggregation: "avg",
  },
  {
    key: "serpMovement",
    label: "SERP-Bewegung",
    chartLabel: "Bewegung",
    color: "#ffa726",
    chartType: "bar",
    aggregation: "sum",
  },
  {
    key: "featureCount",
    label: "SERP-Features",
    chartLabel: "Features",
    color: "#29b6f6",
    chartType: "line",
    aggregation: "avg",
  },
  {
    key: "searchVolume",
    label: "Suchvolumen",
    chartLabel: "Suchvolumen",
    color: "#7e57c2",
    chartType: "line",
    aggregation: "last",
  },
  {
    key: "bestWorstBand",
    label: "Beste / Schlechteste",
    chartLabel: "Beste / Schlechteste",
    color: "#78909c",
    chartType: "band",
    bandKeys: ["bestRankRolling", "worstRankRolling"],
    inverted: true,
    domain: { min: 1, max: 100 },
  },
  // ── OnPage ────────────────────────────────────────────────────────────────
  // APPEND-ONLY, and these must stay last. Series order follows this array
  // (metricSortOrder), and AppPrototypeTrendChart takes its labelled primary
  // and secondary axis from the first two series. Inserting a metric higher up
  // silently re-labels the axes of every saved selection that contains a later
  // metric.
  //
  // All of these are stock values — an inventory count on a given day, not a
  // sum of daily events — so they resample with "last", never "sum": a week
  // holding 1.284 pages every day has 1.284 pages, not 8.988.
  {
    key: "pagesLive",
    label: "Seiten live",
    chartLabel: "Seiten live",
    color: "#ff7043",
    chartType: "line",
    aggregation: "last",
  },
  {
    key: "pagesPending",
    label: "Ausstehend",
    chartLabel: "Ausstehend",
    color: "#ffa726",
    chartType: "line",
    aggregation: "last",
  },
  {
    key: "pagesUnreachable",
    label: "Nicht erreichbar",
    chartLabel: "Nicht erreichbar",
    color: "#ef5350",
    chartType: "line",
    aggregation: "last",
  },
  {
    key: "http2xx",
    label: "HTTP 2xx",
    chartLabel: "HTTP 2xx",
    color: "#26a69a",
    chartType: "line",
    aggregation: "last",
  },
  {
    key: "http3xx",
    label: "HTTP 3xx",
    chartLabel: "HTTP 3xx",
    color: "#29b6f6",
    chartType: "line",
    aggregation: "last",
  },
  {
    key: "http4xx",
    label: "HTTP 4xx",
    chartLabel: "HTTP 4xx",
    color: "#ab47bc",
    chartType: "line",
    aggregation: "last",
  },
  {
    key: "http5xx",
    label: "HTTP 5xx",
    chartLabel: "HTTP 5xx",
    color: "#d81b60",
    chartType: "line",
    aggregation: "last",
  },
  {
    key: "httpUnknown",
    label: "HTTP unbekannt",
    chartLabel: "HTTP unbekannt",
    color: "#78909c",
    chartType: "line",
    aggregation: "last",
  },
  {
    key: "httpErrors",
    label: "HTTP-Fehler",
    chartLabel: "HTTP-Fehler",
    color: "#e91e63",
    chartType: "line",
    aggregation: "last",
  },
  {
    key: "cwvGoodPct",
    label: "CWV gut",
    chartLabel: "CWV gut",
    color: "#66bb6a",
    chartType: "line",
    aggregation: "last",
    domain: { min: 0, max: 100 },
  },
  {
    key: "sitemapCoveragePct",
    label: "Sitemap-Abdeckung",
    chartLabel: "Sitemap-Abdeckung",
    color: "#9ccc65",
    chartType: "line",
    aggregation: "last",
    domain: { min: 0, max: 100 },
  },
  {
    // Tracked-keyword SERP position — a separate key from GSC's `position`,
    // which is impression-weighted and must never draw under the same line.
    // Appended, not placed next to `position`: registry order is axis order.
    key: "serpPosition",
    label: "Ø SERP-Position",
    chartLabel: "SERP-Position",
    color: "#8d6e63",
    chartType: "line",
    aggregation: "avg",
    inverted: true,
  },
  // OnPage vitals: p75 across each page's newest CWV run as of that day — a
  // stock like the other OnPage metrics, so "last".
  {
    key: "lcpP75",
    label: "LCP p75",
    chartLabel: "LCP (s)",
    color: "#42a5f5",
    chartType: "line",
    aggregation: "last",
  },
  {
    key: "inpP75",
    label: "INP p75",
    chartLabel: "INP (ms)",
    color: "#ffca28",
    chartType: "line",
    aggregation: "last",
  },
  {
    key: "clsP75",
    label: "CLS p75",
    chartLabel: "CLS",
    color: "#ec407a",
    chartType: "line",
    aggregation: "last",
  },
] as const satisfies readonly PerformanceChartMetricDefinition[];

export type PerformanceChartMetric =
  (typeof PERFORMANCE_CHART_METRICS)[number]["key"];

export type PerformanceTrendPoint = {
  date: string;
  /** Absent when the source has no GSC data for this point. Never 0 as a
   * stand-in — a zero-click day and a day without GSC coverage are different
   * facts and must not draw the same line. */
  clicks?: number;
  impressions?: number;
  ctr?: number;
  position?: number;
  serpPosition?: number;
  queries?: number;
  queriesTop1?: number;
  queriesTop3?: number;
  queriesTop10?: number;
  rankingCount?: number;
  /* SERP measurement diagnostics for the tooltip — never plotted. Absent
   * for sources without SERP data. */
  /** Shallowest gapless depth reached by the day's diagnosed measurements. */
  serpMeasuredDepth?: number;
  /** Keywords measured only partially or not at all that day ("n"). */
  serpIncompleteKeywords?: number;
  /** Keywords with any measurement row that day ("m"). */
  serpUnitCount?: number;
  keywordsTop1?: number;
  keywordsTop3?: number;
  keywordsTop10?: number;
  pagesTop3?: number;
  pagesTop10?: number;
  visibilityScore?: number;
  /* OnPage stock values. Optional on purpose, like every other field here: a
   * day with no crawl is a day with no measurement, which is a different fact
   * from "zero pages" and must not draw the same line. */
  pagesLive?: number;
  pagesPending?: number;
  pagesUnreachable?: number;
  http2xx?: number;
  http3xx?: number;
  http4xx?: number;
  http5xx?: number;
  httpUnknown?: number;
  httpErrors?: number;
  cwvGoodPct?: number;
  sitemapCoveragePct?: number;
  lcpP75?: number;
  inpP75?: number;
  clsP75?: number;
  newKeywords?: number;
  newPages?: number;
  exactRank?: number;
  avgRankRolling?: number;
  bestRankRolling?: number;
  worstRankRolling?: number;
  rankRangeRolling?: number;
  competitorsPresent?: number;
  serpMovement?: number;
  featureCount?: number;
  searchVolume?: number;
};

export type PerformanceChartAnnotation = {
  id: string;
  date: string;
  note: string;
  keywords: string[];
  pages: string[];
  createdAt: string;
};

export type PerformanceChartScale = "day" | "week" | "month";

export type PerformanceChartDateRange = {
  start: string;
  end: string;
};

export type PerformanceTrendMetricSummary = {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
};

export type PerformanceChartPointOptions = {
  width: number;
  padding: number;
  top: number;
  bottom: number;
  inverted?: boolean;
  minValue?: number;
  maxValue?: number;
};

export type PerformanceChartPointCoordinate = {
  x: number;
  y: number;
};

export type PerformanceChartYAxisTickOptions = {
  inverted?: boolean;
  tickCount?: number;
  /** Fixed scale bounds. Must mirror what the point builders got, or the
   * labels describe a different scale than the line is drawn on. */
  minValue?: number;
  maxValue?: number;
};

export type PerformanceChartYAxisRowOptions = {
  top: number;
  bottom: number;
  tickPositions: readonly number[];
  inverted?: boolean;
};

export type PerformanceChartYAxisRow = {
  label: string;
  y: number;
};

export type PerformanceChartXAxisTickOptions = {
  width: number;
  padding: number;
  maxTicks?: number;
};

export type PerformanceChartHoverIndexOptions = {
  count: number;
  width: number;
  padding: number;
};

export type PerformanceChartTooltipXOptions = {
  anchorX: number;
  chartWidth: number;
  tooltipWidth: number;
  padding: number;
  offset?: number;
};

export type PerformanceAnnotationMarkerDetail = {
  id: string;
  sourceDate: string;
  note: string;
  keywords: string[];
  pages: string[];
};

export type PerformanceAnnotationMarker = {
  id: string;
  date: string;
  x: number;
  number: number;
  label: string;
  annotations: PerformanceAnnotationMarkerDetail[];
};

export type PerformanceAnnotationMarkerOptions = {
  annotations: readonly PerformanceChartAnnotation[];
  trend: readonly PerformanceTrendPoint[];
  scale: PerformanceChartScale;
  width: number;
  padding: number;
};

export type PerformanceAnnotationDateBoundsOptions = {
  dateRange?: PerformanceChartDateRange | null;
  trend: readonly PerformanceTrendPoint[];
};

export const PERFORMANCE_CHART_SCALE_OPTIONS = [
  { value: "day", label: "Täglich" },
  { value: "week", label: "Wöchentlich" },
  { value: "month", label: "Monatlich" },
] as const satisfies readonly {
  value: PerformanceChartScale;
  label: string;
}[];

export const DEFAULT_PERFORMANCE_CHART_SCALE =
  "day" as const satisfies PerformanceChartScale;

export const DEFAULT_SELECTED_PERFORMANCE_METRICS = [
  "clicks",
  "impressions",
] as const satisfies readonly PerformanceChartMetric[];

const allowedPerformanceChartScales = new Set<PerformanceChartScale>(
  PERFORMANCE_CHART_SCALE_OPTIONS.map((option) => option.value),
);

const allowedPerformanceMetrics = new Set<PerformanceChartMetric>(
  PERFORMANCE_CHART_METRICS.map((metric) => metric.key),
);

const metricSortOrder = new Map<PerformanceChartMetric, number>(
  PERFORMANCE_CHART_METRICS.map((metric, index) => [metric.key, index]),
);

export function isPerformanceChartMetric(
  value: unknown,
): value is PerformanceChartMetric {
  return (
    typeof value === "string" &&
    allowedPerformanceMetrics.has(value as PerformanceChartMetric)
  );
}

export function isPerformanceChartScale(
  value: unknown,
): value is PerformanceChartScale {
  return (
    typeof value === "string" &&
    allowedPerformanceChartScales.has(value as PerformanceChartScale)
  );
}

export function normalizePerformanceChartScale(
  value: unknown,
): PerformanceChartScale {
  return isPerformanceChartScale(value)
    ? value
    : DEFAULT_PERFORMANCE_CHART_SCALE;
}

export function normalizePerformanceMetrics(
  value: unknown,
): PerformanceChartMetric[] {
  if (!Array.isArray(value)) {
    return [...DEFAULT_SELECTED_PERFORMANCE_METRICS];
  }

  const uniqueMetrics = Array.from(new Set(value)).filter(
    isPerformanceChartMetric,
  );

  if (uniqueMetrics.length === 0) {
    return [...DEFAULT_SELECTED_PERFORMANCE_METRICS];
  }

  return uniqueMetrics.sort(
    (a, b) => (metricSortOrder.get(a) ?? 0) - (metricSortOrder.get(b) ?? 0),
  );
}

export function togglePerformanceMetric(
  selectedMetrics: readonly PerformanceChartMetric[],
  metric: PerformanceChartMetric,
) {
  const selected = normalizePerformanceMetrics(selectedMetrics);
  const isSelected = selected.includes(metric);

  if (isSelected && selected.length === 1) {
    return selected;
  }

  const nextMetrics = isSelected
    ? selected.filter((selectedMetric) => selectedMetric !== metric)
    : [...selected, metric];

  return normalizePerformanceMetrics(nextMetrics);
}

export function summarizePerformanceTrendMetrics(
  trend: readonly PerformanceTrendPoint[],
): PerformanceTrendMetricSummary {
  let clicks = 0;
  let impressions = 0;
  let weightedPositionTotal = 0;
  let positionWeightTotal = 0;

  for (const point of trend) {
    const pointClicks = Number(point.clicks ?? 0);
    const pointImpressions = Number(point.impressions ?? 0);

    clicks += Number.isFinite(pointClicks) ? pointClicks : 0;
    impressions += Number.isFinite(pointImpressions) ? pointImpressions : 0;

    if (typeof point.position === "number" && Number.isFinite(point.position)) {
      const weight = Math.max(pointImpressions, 1);
      weightedPositionTotal += point.position * weight;
      positionWeightTotal += weight;
    }
  }

  return {
    clicks,
    impressions,
    ctr:
      impressions > 0
        ? Math.round((clicks / impressions) * 100 * 100) / 100
        : 0,
    position:
      positionWeightTotal > 0
        ? Math.round((weightedPositionTotal / positionWeightTotal) * 10) / 10
        : null,
  };
}

function normalizeAnnotationLinks(value: unknown) {
  const rawLinks = Array.isArray(value) ? value : [];
  const links = rawLinks.flatMap((item) =>
    typeof item === "string" ? item.split(/[\n,]+/) : [],
  );

  return Array.from(
    new Set(
      links
        .map((item) => item.trim())
        .filter((item) => item.length > 0)
        .slice(0, 50),
    ),
  );
}

function validChartDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;

  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && isoDateFromChartDate(date) === value;
}

function chartDateFromIso(value: string) {
  if (!validChartDate(value)) return null;

  return new Date(`${value}T00:00:00.000Z`);
}

function todayIsoDate() {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

function isoDateFromChartDate(date: Date) {
  return date.toISOString().slice(0, 10);
}

function daysBetweenInclusive(start: Date, end: Date) {
  return Math.floor((end.getTime() - start.getTime()) / 86_400_000) + 1;
}

export function resolvePerformanceChartScale(
  range: PerformanceChartDateRange | null | undefined,
): PerformanceChartScale {
  const start = range?.start ? chartDateFromIso(range.start) : null;
  const end = range?.end ? chartDateFromIso(range.end) : null;

  if (!start || !end || end < start) return "day";

  const days = daysBetweenInclusive(start, end);

  if (days <= 45) return "day";
  if (days <= 120) return "week";
  return "month";
}

export function resolvePerformanceChartScaleDate(
  dateValue: string,
  scale: PerformanceChartScale,
) {
  const date = chartDateFromIso(dateValue);
  if (!date || scale === "day") return dateValue;

  if (scale === "month") {
    return isoDateFromChartDate(
      new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)),
    );
  }

  const weekday = date.getUTCDay();
  const mondayOffset = weekday === 0 ? -6 : 1 - weekday;
  const weekStart = new Date(date);
  weekStart.setUTCDate(date.getUTCDate() + mondayOffset);

  return isoDateFromChartDate(weekStart);
}

type MetricAccumulator = {
  sum: number;
  count: number;
  min: number;
  max: number;
  lastDate: string;
  lastValue: number;
};

type TrendAccumulator = {
  date: string;
  metrics: Map<PerformanceChartMetric, MetricAccumulator>;
  positionTotal: number;
  positionWeight: number;
};

/** Reads a metric's raw field off a trend point. Unlike
 * getPerformanceTrendMetricValue this does NOT scale CTR to percent and does
 * NOT fall back to clicks for unknown keys — grouping must accumulate the
 * stored value, not the display value. */
function rawTrendValue(
  point: PerformanceTrendPoint,
  metric: PerformanceChartMetric,
) {
  return finiteOrNull((point as Record<string, unknown>)[metric]);
}

export function scalePerformanceTrend(
  trend: readonly PerformanceTrendPoint[],
  scale: PerformanceChartScale,
): PerformanceTrendPoint[] {
  if (scale === "day") return [...trend];

  const groups = new Map<string, TrendAccumulator>();

  for (const point of trend) {
    if (!validChartDate(point.date)) continue;

    const date = resolvePerformanceChartScaleDate(point.date, scale);
    let group = groups.get(date);
    if (!group) {
      group = { date, metrics: new Map(), positionTotal: 0, positionWeight: 0 };
      groups.set(date, group);
    }

    for (const metric of PERFORMANCE_CHART_METRICS) {
      const value = rawTrendValue(point, metric.key);
      if (value === null) continue;

      const accumulator = group.metrics.get(metric.key);
      if (!accumulator) {
        group.metrics.set(metric.key, {
          sum: value,
          count: 1,
          min: value,
          max: value,
          lastDate: point.date,
          lastValue: value,
        });
        continue;
      }

      accumulator.sum += value;
      accumulator.count += 1;
      if (value < accumulator.min) accumulator.min = value;
      if (value > accumulator.max) accumulator.max = value;
      // Compare dates rather than trusting input order: `last` must mean the
      // latest day in the bucket, not the last array entry.
      if (point.date >= accumulator.lastDate) {
        accumulator.lastDate = point.date;
        accumulator.lastValue = value;
      }
    }

    if (typeof point.position === "number" && Number.isFinite(point.position)) {
      const weight = Math.max(finiteOrNull(point.impressions) ?? 0, 1);
      group.positionTotal += point.position * weight;
      group.positionWeight += weight;
    }
  }

  return Array.from(groups.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((group) => {
      const point: PerformanceTrendPoint = { date: group.date };

      for (const metric of PERFORMANCE_CHART_METRICS) {
        // A band has no aggregation of its own — and no accumulator, since
        // rawTrendValue never finds a "bestWorstBand" field on a trend point
        // to sum. Narrowing chartType away from "band" here is also what
        // makes `metric.aggregation` below a plain PerformanceMetricAggregation
        // instead of "possibly missing on the band variant".
        if (metric.chartType === "band") continue;

        const accumulator = group.metrics.get(metric.key);

        if (metric.aggregation === "ctrRatio") {
          const clicks = group.metrics.get("clicks")?.sum ?? 0;
          const impressions = group.metrics.get("impressions")?.sum ?? 0;
          if (impressions > 0) point.ctr = clicks / impressions;
          continue;
        }

        if (metric.aggregation === "impressionWeightedAvg") {
          if (group.positionWeight > 0) {
            point.position =
              Math.round((group.positionTotal / group.positionWeight) * 10) /
              10;
          }
          continue;
        }

        // No accumulator means no point in this bucket ever carried this
        // field — leave it absent (undefined), not 0. If every point that
        // *did* carry it measured 0 (e.g. impressions: 0 all week), the
        // accumulator still exists and its sum is a real, deliberate 0: a
        // measured zero is not the same as "not measured," and this project
        // never coerces the latter into the former (see null-means-not-
        // measured convention). This is why `impressions` can render as a
        // zero line instead of a gap for an all-zero bucket — that is
        // intended, not a leftover of the old allowlist gate.
        if (!accumulator) continue;

        let value: number;
        if (metric.aggregation === "sum") value = accumulator.sum;
        else if (metric.aggregation === "min") value = accumulator.min;
        else if (metric.aggregation === "max") value = accumulator.max;
        else if (metric.aggregation === "last") value = accumulator.lastValue;
        else
          value = Math.round((accumulator.sum / accumulator.count) * 10) / 10;

        (point as unknown as Record<string, number>)[metric.key] = value;
      }

      return point;
    });
}

/**
 * Pads a (possibly sparse) trend — e.g. SERP data that only has a point for
 * dates with a measurement — out to one entry per scale-bucket spanning the
 * full requested date range. Chart geometry positions every point by array
 * index (`padding + index * step`), the same math the x-axis ticks use over
 * this same range. Without this, a trend with fewer points than the range
 * would spread its real points evenly across an assumed full-width domain
 * instead of their true elapsed-time position — e.g. a single data point
 * lands at the left edge (index 0) even when its date is near the range end.
 */
export function alignPerformanceTrendToDateRange(
  trend: readonly PerformanceTrendPoint[],
  range: PerformanceChartDateRange | null | undefined,
  scale: PerformanceChartScale,
): PerformanceTrendPoint[] {
  const scaled = scalePerformanceTrend(trend, scale);

  const start = range?.start ? chartDateFromIso(range.start) : null;
  const end = range?.end ? chartDateFromIso(range.end) : null;
  if (!start || !end || end < start) return scaled;

  const buckets = new Set<string>();
  for (
    const cursor = new Date(start);
    cursor.getTime() <= end.getTime();
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  ) {
    buckets.add(
      resolvePerformanceChartScaleDate(isoDateFromChartDate(cursor), scale),
    );
  }
  if (buckets.size === 0) return scaled;

  const byDate = new Map(scaled.map((point) => [point.date, point] as const));

  return [...buckets].sort().map((date) => byDate.get(date) ?? { date });
}

export function buildPerformanceAnnotationMarkers(
  options: PerformanceAnnotationMarkerOptions,
): PerformanceAnnotationMarker[] {
  const markersByDate = new Map<string, PerformanceAnnotationMarkerDetail[]>();

  for (const annotation of options.annotations) {
    const markerDate = resolvePerformanceChartScaleDate(
      annotation.date,
      options.scale,
    );
    const index = options.trend.findIndex((point) => point.date === markerDate);

    if (index === -1) continue;

    markersByDate.set(markerDate, [
      ...(markersByDate.get(markerDate) ?? []),
      {
        id: annotation.id,
        sourceDate: annotation.date,
        note: annotation.note,
        keywords: annotation.keywords,
        pages: annotation.pages,
      },
    ]);
  }

  return Array.from(markersByDate.entries())
    .sort(([dateA], [dateB]) => dateA.localeCompare(dateB))
    .map(([date, markerAnnotations], index) => {
      const trendIndex = options.trend.findIndex(
        (point) => point.date === date,
      );

      return {
        id: markerAnnotations.map((annotation) => annotation.id).join("-"),
        date,
        x: resolvePerformanceChartPointX(trendIndex, {
          count: options.trend.length,
          width: options.width,
          padding: options.padding,
        }),
        number: index + 1,
        label: markerAnnotations
          .map((annotation) => annotation.note)
          .filter((note) => note.length > 0)
          .join(", "),
        annotations: markerAnnotations,
      };
    });
}

export function resolvePerformanceAnnotationDate(
  point: PerformanceTrendPoint | null | undefined,
  trend: readonly PerformanceTrendPoint[],
) {
  if (validChartDate(point?.date)) return point.date;

  const latestPoint = trend.findLast((item) => validChartDate(item.date));
  return latestPoint?.date ?? "";
}

export function resolvePerformanceAnnotationDateBounds(
  options: PerformanceAnnotationDateBoundsOptions,
) {
  const trendDates = options.trend
    .map((point) => point.date)
    .filter(validChartDate);

  return {
    min: trendDates[0] ?? "",
    max: todayIsoDate(),
  };
}

export function normalizePerformanceChartAnnotations(
  value: unknown,
): PerformanceChartAnnotation[] {
  if (!Array.isArray(value)) return [];

  return value
    .map((item) => {
      if (!item || typeof item !== "object") return null;

      const annotation = item as Record<string, unknown>;
      const id = typeof annotation.id === "string" ? annotation.id.trim() : "";
      const note =
        typeof annotation.note === "string" ? annotation.note.trim() : "";
      const createdAt =
        typeof annotation.createdAt === "string"
          ? annotation.createdAt.trim()
          : "";

      if (!id || !validChartDate(annotation.date) || !note || !createdAt) {
        return null;
      }

      return {
        id,
        date: annotation.date,
        note,
        keywords: normalizeAnnotationLinks(annotation.keywords),
        pages: normalizeAnnotationLinks(annotation.pages),
        createdAt,
      };
    })
    .filter((item): item is PerformanceChartAnnotation => item !== null);
}

/**
 * Generic over the specific key so the return type is narrowed to the one
 * matching registry entry (e.g. `getPerformanceMetricDefinition("bestWorstBand")`
 * resolves to the band shape with `bandKeys`, not the whole registry union) —
 * callers that already know which metric they asked for don't need a manual
 * widening cast to read its `aggregation`/`bandKeys`. The `inverted`/`domain`
 * intersection keeps those two always readable as optional even on entries
 * whose literal (as const) shape omits them outright.
 */
export function getPerformanceMetricDefinition<
  K extends PerformanceChartMetric,
>(
  metric: K,
): Extract<(typeof PERFORMANCE_CHART_METRICS)[number], { key: K }> & {
  inverted?: boolean;
  domain?: { min: number; max: number };
} {
  return PERFORMANCE_CHART_METRICS.find(
    (
      item,
    ): item is Extract<
      (typeof PERFORMANCE_CHART_METRICS)[number],
      { key: K }
    > => item.key === metric,
  )!;
}

function finiteOrNull(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function finiteValues(values: readonly (number | null)[]) {
  return values.filter(
    (value): value is number =>
      typeof value === "number" && Number.isFinite(value),
  );
}

function chartValueDomain(
  values: readonly number[],
  options: { inverted?: boolean; minValue?: number; maxValue?: number } = {},
) {
  if (
    typeof options.minValue === "number" &&
    typeof options.maxValue === "number"
  ) {
    return { minValue: options.minValue, maxValue: options.maxValue };
  }
  const baseline = options.inverted ? 1 : 0;
  return {
    minValue: Math.min(baseline, ...values),
    maxValue: Math.max(baseline, ...values),
  };
}

function formatAxisNumber(value: number) {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded)
    ? String(rounded)
    : rounded.toLocaleString("de-DE", {
        maximumFractionDigits: 1,
        minimumFractionDigits: 1,
      });
}

function formatShortDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return "";

  const year = match[1]!;
  const month = match[2]!;
  const day = match[3]!;
  return `${day}.${month}.${year.slice(-2)}`;
}

const tooltipDateFormatter = new Intl.DateTimeFormat("de-DE", {
  weekday: "long",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

const scaleRangeDateFormatter = new Intl.DateTimeFormat("de-DE", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

const tooltipValueFormatter = new Intl.NumberFormat("de-DE", {
  maximumFractionDigits: 1,
});

const clsTooltipFormatter = new Intl.NumberFormat("de-DE", {
  maximumFractionDigits: 3,
});

function roundedChartNumber(value: number) {
  return Math.round(value * 10) / 10;
}

export function getPerformanceTrendMetricValue(
  point: PerformanceTrendPoint,
  metric: PerformanceChartMetric,
) {
  if (metric === "impressions") return finiteOrNull(point.impressions);
  if (metric === "ctr") {
    const ctr = finiteOrNull(point.ctr);
    return ctr === null ? null : ctr * 100;
  }
  if (metric === "position") return finiteOrNull(point.position);
  if (metric === "serpPosition") return finiteOrNull(point.serpPosition);
  if (metric === "queries") return finiteOrNull(point.queries);
  if (metric === "queriesTop1") return finiteOrNull(point.queriesTop1);
  if (metric === "queriesTop3") return finiteOrNull(point.queriesTop3);
  if (metric === "queriesTop10") return finiteOrNull(point.queriesTop10);
  if (metric === "rankingCount") return finiteOrNull(point.rankingCount);
  if (metric === "keywordsTop1") return finiteOrNull(point.keywordsTop1);
  if (metric === "keywordsTop3") return finiteOrNull(point.keywordsTop3);
  if (metric === "keywordsTop10") return finiteOrNull(point.keywordsTop10);
  if (metric === "pagesTop3") return finiteOrNull(point.pagesTop3);
  if (metric === "pagesTop10") return finiteOrNull(point.pagesTop10);
  if (metric === "visibilityScore") return finiteOrNull(point.visibilityScore);
  if (metric === "newKeywords") return finiteOrNull(point.newKeywords);
  if (metric === "newPages") return finiteOrNull(point.newPages);
  if (metric === "exactRank") return finiteOrNull(point.exactRank);
  if (metric === "avgRankRolling") return finiteOrNull(point.avgRankRolling);
  if (metric === "bestRankRolling") return finiteOrNull(point.bestRankRolling);
  if (metric === "worstRankRolling")
    return finiteOrNull(point.worstRankRolling);
  if (metric === "rankRangeRolling")
    return finiteOrNull(point.rankRangeRolling);
  if (metric === "competitorsPresent")
    return finiteOrNull(point.competitorsPresent);
  if (metric === "serpMovement") return finiteOrNull(point.serpMovement);
  if (metric === "featureCount") return finiteOrNull(point.featureCount);
  if (metric === "searchVolume") return finiteOrNull(point.searchVolume);
  if (metric === "pagesLive") return finiteOrNull(point.pagesLive);
  if (metric === "pagesPending") return finiteOrNull(point.pagesPending);
  if (metric === "pagesUnreachable")
    return finiteOrNull(point.pagesUnreachable);
  if (metric === "http2xx") return finiteOrNull(point.http2xx);
  if (metric === "http3xx") return finiteOrNull(point.http3xx);
  if (metric === "http4xx") return finiteOrNull(point.http4xx);
  if (metric === "http5xx") return finiteOrNull(point.http5xx);
  if (metric === "httpUnknown") return finiteOrNull(point.httpUnknown);
  if (metric === "httpErrors") return finiteOrNull(point.httpErrors);
  if (metric === "cwvGoodPct") return finiteOrNull(point.cwvGoodPct);
  if (metric === "sitemapCoveragePct")
    return finiteOrNull(point.sitemapCoveragePct);
  if (metric === "lcpP75") return finiteOrNull(point.lcpP75);
  if (metric === "inpP75") return finiteOrNull(point.inpP75);
  if (metric === "clsP75") return finiteOrNull(point.clsP75);
  if (metric === "bestWorstBand") return null;

  return finiteOrNull(point.clicks);
}

export function resolvePerformanceChartWidth(
  measuredWidth: number,
  fallbackWidth: number,
) {
  return Number.isFinite(measuredWidth) && measuredWidth > 0
    ? Math.round(measuredWidth)
    : fallbackWidth;
}

export function resolvePerformanceChartHoverIndex(
  pointerX: number,
  options: PerformanceChartHoverIndexOptions,
) {
  if (options.count <= 0) return null;
  if (options.count === 1) return 0;

  const plotWidth = options.width - options.padding * 2;
  if (!Number.isFinite(pointerX) || plotWidth <= 0) return null;

  const ratio = (pointerX - options.padding) / plotWidth;
  const index = Math.round(ratio * (options.count - 1));

  return Math.max(0, Math.min(options.count - 1, index));
}

export function resolvePerformanceChartPointX(
  index: number,
  options: PerformanceChartHoverIndexOptions,
) {
  if (options.count <= 1) return roundedChartNumber(options.padding);

  const step = (options.width - options.padding * 2) / (options.count - 1);
  return roundedChartNumber(options.padding + index * step);
}

export function resolvePerformanceChartTooltipX(
  options: PerformanceChartTooltipXOptions,
) {
  const offset = options.offset ?? 12;
  const minX = options.padding;
  const maxX = options.chartWidth - options.padding - options.tooltipWidth;
  const rightX = options.anchorX + offset;

  if (rightX <= maxX) return roundedChartNumber(Math.max(minX, rightX));

  const leftX = options.anchorX - offset - options.tooltipWidth;
  return roundedChartNumber(Math.max(minX, Math.min(maxX, leftX)));
}

export function formatPerformanceChartTooltipDate(value: string) {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return value;

  return tooltipDateFormatter.format(date);
}

export function formatPerformanceChartScaleDateRange(
  value: string,
  scale: PerformanceChartScale,
  range?: PerformanceChartDateRange,
) {
  if (scale === "day") return formatPerformanceChartTooltipDate(value);

  const start = chartDateFromIso(value);
  if (!start) return value;

  const end = new Date(start);

  if (scale === "week") {
    end.setUTCDate(start.getUTCDate() + 6);
  } else {
    end.setUTCMonth(start.getUTCMonth() + 1, 0);
  }

  const rangeStart = range?.start ? chartDateFromIso(range.start) : null;
  const rangeEnd = range?.end ? chartDateFromIso(range.end) : null;
  const displayStart =
    rangeStart && rangeStart > start && rangeStart <= end ? rangeStart : start;
  const displayEnd =
    rangeEnd && rangeEnd < end && rangeEnd >= start ? rangeEnd : end;

  return `${scaleRangeDateFormatter.format(displayStart)} - ${scaleRangeDateFormatter.format(displayEnd)}`;
}

export function formatPerformanceChartTooltipValue(
  value: number | null,
  metric: PerformanceChartMetric,
) {
  if (value === null || !Number.isFinite(value)) return "-";

  // CLS lives in hundredths; one fraction digit would print 0.05 as "0,1".
  if (metric === "clsP75") return clsTooltipFormatter.format(value);

  const suffix =
    metric === "ctr"
      ? " %"
      : metric === "lcpP75"
        ? " s"
        : metric === "inpP75"
          ? " ms"
          : "";
  return `${tooltipValueFormatter.format(value)}${suffix}`;
}

export function buildPerformanceChartPoints(
  values: readonly (number | null)[],
  options: PerformanceChartPointOptions,
) {
  return buildPerformanceChartPointCoordinates(values, options)
    .map((point) =>
      point === null ? null : `${point.x.toFixed(1)},${point.y.toFixed(1)}`,
    )
    .filter((point): point is string => point !== null)
    .join(" ");
}

export function buildPerformanceChartPointCoordinates(
  values: readonly (number | null)[],
  options: PerformanceChartPointOptions,
) {
  const source =
    values.length > 1 ? values : [values[0] ?? null, values[0] ?? null];
  const availableValues = finiteValues(source);

  if (availableValues.length === 0) return [];

  const { minValue, maxValue } = chartValueDomain(availableValues, {
    inverted: options.inverted,
    minValue: options.minValue,
    maxValue: options.maxValue,
  });
  const range = maxValue - minValue;
  const isConstant = range === 0;
  const step =
    source.length > 1
      ? (options.width - options.padding * 2) / (source.length - 1)
      : 0;

  return source.map((value, index) => {
    if (typeof value !== "number" || !Number.isFinite(value)) return null;

    const x = options.padding + index * step;
    const ratio = isConstant ? 0 : (value - minValue) / range;
    const y = options.inverted
      ? options.top + ratio * (options.bottom - options.top)
      : options.bottom - ratio * (options.bottom - options.top);

    return {
      x: roundedChartNumber(x),
      y: roundedChartNumber(y),
    };
  });
}

/**
 * Polygon point-strings for a band between two edge series, one per
 * uninterrupted run.
 *
 * A single polygon across the whole range would claim a span on days that
 * were never measured. Both edges are laid out with the same options as the
 * line they wrap, so a shared fixed domain puts equal values at equal
 * heights.
 */
export function buildPerformanceChartBandSegments(
  upperValues: readonly (number | null)[],
  lowerValues: readonly (number | null)[],
  options: PerformanceChartPointOptions,
): string[] {
  const upper = buildPerformanceChartPointCoordinates(upperValues, options);
  const lower = buildPerformanceChartPointCoordinates(lowerValues, options);

  const segments: string[] = [];
  let run: {
    upper: PerformanceChartPointCoordinate;
    lower: PerformanceChartPointCoordinate;
  }[] = [];

  const flush = () => {
    // One x-position is a line, not an area.
    if (run.length > 1) {
      const forward = run.map(
        (p) => `${p.upper.x.toFixed(1)},${p.upper.y.toFixed(1)}`,
      );
      const backward = [...run]
        .reverse()
        .map((p) => `${p.lower.x.toFixed(1)},${p.lower.y.toFixed(1)}`);
      segments.push([...forward, ...backward].join(" "));
    }
    run = [];
  };

  for (let index = 0; index < upper.length; index += 1) {
    const upperPoint = upper[index];
    const lowerPoint = lower[index];

    if (!upperPoint || !lowerPoint) {
      flush();
      continue;
    }

    run.push({ upper: upperPoint, lower: lowerPoint });
  }

  flush();

  return segments;
}

export function buildPerformanceChartTrendLine(
  values: readonly (number | null)[],
  options: PerformanceChartPointOptions,
) {
  const source =
    values.length > 1 ? values : [values[0] ?? null, values[0] ?? null];

  const points: { index: number; value: number }[] = [];
  source.forEach((value, index) => {
    if (typeof value === "number" && Number.isFinite(value)) {
      points.push({ index, value });
    }
  });

  if (points.length < 2) return "";

  const count = points.length;
  const sumX = points.reduce((total, point) => total + point.index, 0);
  const sumY = points.reduce((total, point) => total + point.value, 0);
  const sumXY = points.reduce(
    (total, point) => total + point.index * point.value,
    0,
  );
  const sumXX = points.reduce(
    (total, point) => total + point.index * point.index,
    0,
  );
  const denominator = count * sumXX - sumX * sumX;
  if (denominator === 0) return "";

  const slope = (count * sumXY - sumX * sumY) / denominator;
  const intercept = (sumY - slope * sumX) / count;

  const { minValue, maxValue } = chartValueDomain(finiteValues(source), {
    inverted: options.inverted,
    minValue: options.minValue,
    maxValue: options.maxValue,
  });
  const range = maxValue - minValue;
  const isConstant = range === 0;
  const step =
    source.length > 1
      ? (options.width - options.padding * 2) / (source.length - 1)
      : 0;

  const toPoint = (index: number) => {
    const value = intercept + slope * index;
    const x = options.padding + index * step;
    const ratio = isConstant
      ? 0
      : Math.min(1, Math.max(0, (value - minValue) / range));
    const y = options.inverted
      ? options.top + ratio * (options.bottom - options.top)
      : options.bottom - ratio * (options.bottom - options.top);

    return `${roundedChartNumber(x).toFixed(1)},${roundedChartNumber(y).toFixed(1)}`;
  };

  return `${toPoint(points[0]!.index)} ${toPoint(points[count - 1]!.index)}`;
}

export function buildPerformanceChartBars(
  values: readonly (number | null)[],
  options: PerformanceChartPointOptions,
) {
  const source =
    values.length > 1 ? values : [values[0] ?? null, values[0] ?? null];
  const availableValues = finiteValues(source);
  const maxValue =
    availableValues.length > 0 ? Math.max(...availableValues) : 0;
  const scale = maxValue > 0 ? maxValue : 1;
  const step =
    source.length > 1
      ? (options.width - options.padding * 2) / (source.length - 1)
      : 0;

  return source.map((value, index) => {
    if (typeof value !== "number" || !Number.isFinite(value)) return null;

    const x = options.padding + index * step;
    const ratio = value / scale;
    const height = ratio * (options.bottom - options.top);
    const y = options.bottom - height;

    return {
      x: Math.round(x * 10) / 10,
      y: Math.round(y * 10) / 10,
      height: Math.round(height * 10) / 10,
    };
  });
}

export function buildPerformanceChartYAxisTicks(
  values: readonly (number | null)[],
  options: PerformanceChartYAxisTickOptions = {},
) {
  const availableValues = finiteValues(values);
  if (availableValues.length === 0) return [];

  const tickCount = Math.max(2, options.tickCount ?? 5);
  const { minValue, maxValue } = chartValueDomain(availableValues, {
    inverted: options.inverted,
    minValue: options.minValue,
    maxValue: options.maxValue,
  });
  const range = maxValue - minValue;

  if (range === 0) {
    return [formatAxisNumber(minValue)];
  }

  const ascendingTicks = Array.from({ length: tickCount }, (_, index) => {
    const ratio = tickCount === 1 ? 0 : index / (tickCount - 1);
    return minValue + ratio * range;
  });
  const visualTicks = options.inverted
    ? ascendingTicks
    : [...ascendingTicks].reverse();

  return visualTicks.map(formatAxisNumber);
}

export function buildPerformanceChartYAxisRows(
  labels: readonly string[],
  options: PerformanceChartYAxisRowOptions,
): PerformanceChartYAxisRow[] {
  if (labels.length === 0) return [];

  if (labels.length === 1) {
    return [
      {
        label: labels[0]!,
        y: options.inverted ? options.top : options.bottom,
      },
    ];
  }

  return labels.map((label, index) => ({
    label,
    y: options.tickPositions[index] ?? options.top,
  }));
}

export function buildPerformanceChartXAxisTicks(
  trend: readonly PerformanceTrendPoint[],
  options: PerformanceChartXAxisTickOptions,
) {
  const datedTrend = trend.filter((point) => formatShortDate(point.date));
  if (datedTrend.length === 0) return [];

  const tickCount = Math.min(options.maxTicks ?? 8, datedTrend.length);
  const step =
    datedTrend.length > 1
      ? (options.width - options.padding * 2) / (datedTrend.length - 1)
      : 0;
  const selectedIndexes = Array.from({ length: tickCount }, (_, index) =>
    tickCount === 1
      ? 0
      : Math.round((index * (datedTrend.length - 1)) / (tickCount - 1)),
  );
  const uniqueIndexes = Array.from(new Set(selectedIndexes));

  return uniqueIndexes.map((index) => ({
    label: formatShortDate(datedTrend[index]!.date),
    x: Math.round((options.padding + index * step) * 10) / 10,
  }));
}
