/* Daily Search Console series of a page or a group, turned into chart metrics.
   A day without a position or without impressions has no position or CTR. */
import type { DetailChartMetric } from "./detail-chart";
import {
  formatAveragePosition,
  formatPercentValue,
} from "~~/shared/utils/detail-format";

export type SearchTrendPoint = {
  date: string;
  clicks?: number | null;
  impressions?: number | null;
  position?: number | null;
};

/** There is no position 0; some payloads send it for "unknown". */
export const knownPosition = (position: number | null | undefined) =>
  typeof position === "number" && position > 0 ? position : null;

const numberOrNull = (value: number | null | undefined) =>
  typeof value === "number" ? value : null;

/** In percent, 0-100. */
export const clickRate = (point: SearchTrendPoint) =>
  point.impressions && point.impressions > 0
    ? ((point.clicks ?? 0) / point.impressions) * 100
    : null;

type Translate = (key: string, params?: Record<string, unknown>) => string;

export function searchTrendMetrics(
  t: Translate,
  trend: readonly SearchTrendPoint[],
  subtitle: string,
  locale = "de",
): DetailChartMetric[] {
  const series = (
    key: string,
    value: (point: SearchTrendPoint) => number | null,
  ) => [
    {
      key,
      name: t(`detail.metrics.${key}`),
      color: "blue" as const,
      points: trend.map((point) => ({ date: point.date, value: value(point) })),
    },
  ];
  const base = (key: string) => ({
    key,
    label: t(`detail.metrics.${key}`),
    title: t(`detail.metrics.${key}Title`),
    subtitle,
  });

  return [
    {
      ...base("clicks"),
      kind: "bar",
      axis: "count",
      unit: t("detail.metrics.clicks"),
      series: series("clicks", (point) => numberOrNull(point.clicks)),
    },
    {
      ...base("impressions"),
      kind: "line",
      axis: "count",
      series: series("impressions", (point) => numberOrNull(point.impressions)),
    },
    {
      ...base("ctr"),
      kind: "line",
      axis: "ratio",
      format: (value: number) => formatPercentValue(value, locale),
      series: series("ctr", clickRate),
    },
    {
      ...base("position"),
      kind: "line",
      axis: "position",
      inverted: true,
      format: (value: number) => formatAveragePosition(value, locale),
      series: series("position", (point) => knownPosition(point.position)),
    },
  ];
}
