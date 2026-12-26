/* The data of the one chart a detail page has: a switch between metrics, each
   drawn as bars or lines, with a table of the same values. */
import { localeTag } from "~~/shared/utils/locale-tag";
import type { RhAxisKind, RhSeriesColor } from "./rh-chart";
import type { RhFact } from "./rh-types";
import type { SerpGapDay } from "~~/shared/types/serp-rankings";
import type { OutlookMonth } from "./volume-outlook";

export type DetailChartPoint = { date: string; value: number | null };

export type DetailChartSeries = {
  key: string;
  name: string;
  color: RhSeriesColor;
  points: DetailChartPoint[];
  /** The own domain, whose reasons a gap names first. */
  own?: boolean;
  /** Why a point is null, said on the chart with `bridgeGaps`. */
  gaps?: SerpGapDay[];
};

export type DetailChartMetric = {
  key: string;
  /** The segment of the metric switch. */
  label: string;
  title: string;
  subtitle?: string;
  /** Bars take the first series only. "months" draws `months` instead of the
   *  series, "figures" has nothing to draw. */
  kind: "bar" | "line" | "months" | "figures";
  /** Headline values above the drawing. */
  figures?: RhFact[];
  months?: OutlookMonth[];
  /** A metric without a tile of its own: the tile it is offered under. */
  under?: string;
  axis?: RhAxisKind;
  inverted?: boolean;
  format?: (value: number) => string;
  /** Said in the table for a null that is unknown rather than absent. */
  unknownText?: string;
  /** What a bar counts, for the hover text. */
  unit?: string;
  /** Lines: link measured points across gaps and say why (RANKH-160). */
  bridgeGaps?: boolean;
  series: DetailChartSeries[];
};

export const formatChartValue = (value: number, locale = "de") =>
  value.toLocaleString(localeTag(locale), { maximumFractionDigits: 1 });

export const hasChartValues = (metric: DetailChartMetric) => {
  if (metric.kind === "figures") return Boolean(metric.figures?.length);
  if (metric.kind === "months") {
    return Boolean(metric.months?.some((month) => month.value !== null));
  }
  return metric.series.some((series) =>
    series.points.some((point) => point.value !== null),
  );
};

/** The metric picked and those offered with it: its own tile's family. */
export function metricFamily(
  metrics: readonly DetailChartMetric[],
  key: string | null,
): DetailChartMetric[] {
  const open = metrics.find((metric) => metric.key === key);
  if (!open) return [];
  const root = open.under ?? open.key;
  return metrics.filter(
    (metric) => metric.key === root || metric.under === root,
  );
}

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
