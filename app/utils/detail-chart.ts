/* The data of the one chart a detail page has: a switch between metrics, each
   drawn as bars or lines, with a table of the same values. */
import { localeTag } from "./locale-tag";
import type { RhAxisKind, RhSeriesColor } from "./rh-chart";

export type DetailChartPoint = { date: string; value: number | null };

export type DetailChartSeries = {
  key: string;
  name: string;
  color: RhSeriesColor;
  points: DetailChartPoint[];
};

export type DetailChartMetric = {
  key: string;
  /** The segment of the metric switch. */
  label: string;
  title: string;
  subtitle?: string;
  /** Bars take the first series only. */
  kind: "bar" | "line";
  axis?: RhAxisKind;
  inverted?: boolean;
  format?: (value: number) => string;
  /** What a bar counts, for the hover text. */
  unit?: string;
  series: DetailChartSeries[];
};

export const formatChartValue = (value: number, locale = "de") =>
  value.toLocaleString(localeTag(locale), { maximumFractionDigits: 1 });

export const hasChartValues = (metric: DetailChartMetric) =>
  metric.series.some((series) =>
    series.points.some((point) => point.value !== null),
  );

/** One row per day that has a value in any series, newest first. */
export function chartTableRows(metric: DetailChartMetric) {
  const byDate = new Map<string, Array<number | null>>();
  metric.series.forEach((series, column) => {
    for (const point of series.points) {
      if (point.value === null) continue;
      const row =
        byDate.get(point.date) ?? metric.series.map((): number | null => null);
      row[column] = point.value;
      byDate.set(point.date, row);
    }
  });
  return [...byDate.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([date, values]) => ({ date, values }));
}

/** The newest value of each series, for the text that stands in for the drawing. */
export function chartLatestValues(metric: DetailChartMetric, locale = "de") {
  const format =
    metric.format ?? ((value: number) => formatChartValue(value, locale));
  return metric.series.flatMap((series) => {
    const latest = series.points
      .filter((point) => point.value !== null)
      .sort((a, b) => a.date.localeCompare(b.date))
      .at(-1);
    return latest ? [`${series.name} ${format(latest.value!)}`] : [];
  });
}
