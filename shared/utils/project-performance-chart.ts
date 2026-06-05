export const PROJECT_PERFORMANCE_SELECTED_METRICS_PROPERTY_KEY =
  "project.performance.selectedMetrics";

export const PERFORMANCE_CHART_METRICS = [
  {
    key: "clicks",
    label: "Klicks",
    chartLabel: "Klicks",
    color: "#4285f4",
  },
  {
    key: "impressions",
    label: "Impressionen",
    chartLabel: "Impressionen",
    color: "#673ab7",
  },
  {
    key: "ctr",
    label: "CTR",
    chartLabel: "CTR",
    color: "#00acc1",
  },
  {
    key: "position",
    label: "Ø Position",
    chartLabel: "Position",
    color: "#f29900",
  },
] as const;

export type PerformanceChartMetric =
  (typeof PERFORMANCE_CHART_METRICS)[number]["key"];

export type PerformanceTrendPoint = {
  date: string;
  clicks: number;
  impressions?: number;
  ctr?: number;
  position?: number;
};

export type PerformanceChartPointOptions = {
  width: number;
  padding: number;
  top: number;
  bottom: number;
  inverted?: boolean;
};

export type PerformanceChartYAxisTickOptions = {
  inverted?: boolean;
  tickCount?: number;
};

export type PerformanceChartXAxisTickOptions = {
  width: number;
  padding: number;
  maxTicks?: number;
};

export const DEFAULT_SELECTED_PERFORMANCE_METRICS = [
  "clicks",
  "impressions",
] as const satisfies readonly PerformanceChartMetric[];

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

export function getPerformanceMetricDefinition(metric: PerformanceChartMetric) {
  return PERFORMANCE_CHART_METRICS.find((item) => item.key === metric)!;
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

export function buildPerformanceChartPoints(
  values: readonly (number | null)[],
  options: PerformanceChartPointOptions,
) {
  const source =
    values.length > 1 ? values : [values[0] ?? null, values[0] ?? null];
  const availableValues = finiteValues(source);

  if (availableValues.length === 0) return "";

  const minValue = Math.min(...availableValues);
  const maxValue = Math.max(...availableValues);
  const range = maxValue - minValue;
  const isConstant = range === 0;
  const step =
    source.length > 1
      ? (options.width - options.padding * 2) / (source.length - 1)
      : 0;

  return source
    .map((value, index) => {
      if (typeof value !== "number" || !Number.isFinite(value)) return null;

      const x = options.padding + index * step;
      const ratio = isConstant ? 0.5 : (value - minValue) / range;
      const y = options.inverted
        ? options.top + ratio * (options.bottom - options.top)
        : options.bottom - ratio * (options.bottom - options.top);

      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .filter((point): point is string => point !== null)
    .join(" ");
}

export function buildPerformanceChartYAxisTicks(
  values: readonly (number | null)[],
  options: PerformanceChartYAxisTickOptions = {},
) {
  const availableValues = finiteValues(values);
  if (availableValues.length === 0) return [];

  const tickCount = Math.max(2, options.tickCount ?? 5);
  const minValue = Math.min(...availableValues);
  const maxValue = Math.max(...availableValues);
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
