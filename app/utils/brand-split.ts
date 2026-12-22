/* The brand against non-brand table of the Search Console overview. */
import type { BrandSplitPoint } from "~~/shared/types/gsc-brand";
import { previousIsoWindow, shiftIsoDay } from "./iso-day";
import { localeTag, percentSign } from "~~/shared/utils/locale-tag";
import {
  deltaTone,
  formatPercentDelta,
  formatPointDelta,
  formatPositionDelta,
  type DeltaTone,
  type DeltaTranslate,
} from "~~/shared/utils/rh-delta";

/**
 * Where a weekly point sits on the day axis: on the last day of its week, not
 * the first, so the newest week reaches the end of the window instead of
 * stopping a week short. A week that runs past the window ends on its last day.
 */
export const weekPlotDay = (weekStart: string, endDate: string) => {
  const weekEnd = shiftIsoDay(weekStart, 6);
  return weekEnd < endDate ? weekEnd : endDate;
};

export type SplitSegment = "brand" | "nonBrand";

export type SegmentTotals = {
  clicks: number;
  impressions: number;
  /** Percent; null without impressions. */
  ctr: number | null;
  /** Impression-weighted over the days that have a position. */
  position: number | null;
};

export function segmentTotals(
  series: readonly BrandSplitPoint[],
  segment: SplitSegment,
): SegmentTotals {
  let clicks = 0;
  let impressions = 0;
  let weighted = 0;
  let weight = 0;
  for (const point of series) {
    const day = point[segment];
    clicks += day.clicks;
    impressions += day.impressions;
    if (day.position !== null) {
      weighted += day.position * day.impressions;
      weight += day.impressions;
    }
  }
  return {
    clicks,
    impressions,
    ctr: impressions > 0 ? (clicks / impressions) * 100 : null,
    position: weight > 0 ? weighted / weight : null,
  };
}

const yearBefore = (isoDay: string) => {
  const [year, month, day] = isoDay.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  /* 29 February falls back to the 28th, as on the server. */
  const last = new Date(Date.UTC(year - 1, month, 0)).getUTCDate();
  return shiftIsoDay(
    `${year - 1}-${String(month).padStart(2, "0")}-01`,
    Math.min(day, last) - 1,
  );
};

/** The window the changes are measured against, as the server picks it. */
export const comparisonRange = (
  range: { startDate: string; endDate: string },
  compare: string,
) =>
  compare === "year"
    ? {
        startDate: yearBefore(range.startDate),
        endDate: yearBefore(range.endDate),
      }
    : previousIsoWindow(range.startDate, range.endDate);

export type SplitCell = {
  value: string;
  change: string | null;
  tone: DeltaTone;
};

export type SplitRow = {
  key: "share" | "clicks" | "impressions" | "ctr" | "position";
  nonBrand: SplitCell;
  brand: SplitCell;
};

const relative = (now: number, before: number | undefined) =>
  before ? ((now - before) / before) * 100 : null;

const cell = (
  value: string,
  delta: number | null,
  format: (delta: number) => string,
  options: { lowerIsBetter?: boolean; digits?: number } = {},
): SplitCell => ({
  value,
  change: delta === null ? null : format(delta),
  tone: deltaTone(delta, options),
});

/**
 * The rows of the table. `previous` is null while the comparison window has not
 * answered or has no split: then no row claims a change.
 */
export function splitRows(
  t: DeltaTranslate,
  current: readonly BrandSplitPoint[],
  previous: readonly BrandSplitPoint[] | null,
  locale = "de",
): SplitRow[] {
  const number = (value: number, digits = 0) =>
    value.toLocaleString(localeTag(locale), {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
  const percent = (delta: number) => formatPercentDelta(delta, locale);
  const now = {
    brand: segmentTotals(current, "brand"),
    nonBrand: segmentTotals(current, "nonBrand"),
  };
  const before = previous?.length
    ? {
        brand: segmentTotals(previous, "brand"),
        nonBrand: segmentTotals(previous, "nonBrand"),
      }
    : null;
  const clicks = now.brand.clicks + now.nonBrand.clicks;

  const row = (
    key: SplitRow["key"],
    build: (segment: SplitSegment) => SplitCell,
  ): SplitRow => ({
    key,
    nonBrand: build("nonBrand"),
    brand: build("brand"),
  });
  const difference = (
    segment: SplitSegment,
    pick: (totals: SegmentTotals) => number | null,
  ) => {
    const a = pick(now[segment]);
    const b = before ? pick(before[segment]) : null;
    return a === null || b === null ? null : a - b;
  };

  return [
    row("share", (segment) => ({
      value: clicks
        ? `${Math.round((now[segment].clicks / clicks) * 100)}${percentSign(locale)}`
        : "—",
      change: null,
      tone: "neutral",
    })),
    row("clicks", (segment) =>
      cell(
        number(now[segment].clicks),
        relative(now[segment].clicks, before?.[segment].clicks),
        percent,
        { digits: 1 },
      ),
    ),
    row("impressions", (segment) =>
      cell(
        number(now[segment].impressions),
        relative(now[segment].impressions, before?.[segment].impressions),
        percent,
        { digits: 1 },
      ),
    ),
    row("ctr", (segment) =>
      cell(
        now[segment].ctr === null
          ? "—"
          : `${number(now[segment].ctr!, 2)}${percentSign(locale)}`,
        difference(segment, (totals) => totals.ctr),
        (delta) => formatPointDelta(t, delta, locale),
      ),
    ),
    row("position", (segment) =>
      cell(
        now[segment].position === null
          ? "—"
          : number(now[segment].position!, 1),
        difference(segment, (totals) => totals.position),
        (delta) => formatPositionDelta(t, delta, locale),
        { lowerIsBetter: true, digits: 1 },
      ),
    ),
  ];
}
