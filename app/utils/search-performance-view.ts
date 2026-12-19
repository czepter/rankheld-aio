/*
 * What the combined Search Performance pages show: which columns a list has,
 * how a missing side reads, how the two KPI strips fit together. Pure.
 *
 * Positions and click rates are never combined here. A sum exists only for
 * clicks and impressions, and only where the caller says both sources count
 * the same unit of time.
 */

import type { BingOverviewData } from "~~/shared/types/bing";
import { bingCrawlTiles, type BingReadOutcome } from "./bing-section";
import { blankKpi, type SectionKpi, type SectionState } from "./section-state";
import {
  formatInt,
  formatOptionalPosition,
  formatPct,
} from "./prototype-format";
import { searchConsoleKpis } from "./overview-kpis";
import { shiftIsoDay } from "./iso-day";
import { dailySeries } from "./rh-chart";
import { mergePageRows } from "./search-performance-merge";
import type { OverviewKpi } from "./overview-kpis";
import { deltaTone, formatPercentDelta, type DeltaTranslate } from "./rh-delta";

export type ListMode = "google" | "bing" | "all";

/**
 * Which table a list page draws. A Bing answer that is hidden or failed
 * degrades to the Google view, so the page never shows an empty table for a
 * missing source. While Bing is still loading the caller passes
 * `bingUsable: true`, so the chosen columns stay put (with dashes).
 */
export function listMode(input: {
  includeGoogle: boolean;
  includeBing: boolean;
  bingUsable: boolean;
  /**
   * The Bing answer, when there is one. With Bing alone chosen, a filter Bing
   * cannot honour (country, brand) leaves its table empty and explained
   * instead of swapping in Google figures under the Bing switch.
   */
  bingOutcome?: BingReadOutcome | null;
}): ListMode {
  const outcome = input.bingOutcome;
  const hiddenByFilter =
    !!outcome &&
    !outcome.usable &&
    (outcome.reason === "country_filter" || outcome.reason === "brand_filter");
  const showBing =
    input.includeBing &&
    (input.bingUsable || (!input.includeGoogle && hiddenByFilter));
  const showGoogle = input.includeGoogle || !showBing;
  if (showBing && showGoogle) return "all";
  return showBing ? "bing" : "google";
}

/**
 * The i18n key of the notice that says why Bing figures are missing although
 * they were asked for; null while they show, while the answer is loading, or
 * when Bing was not asked.
 */
export function bingNoticeKey(input: {
  includeBing: boolean;
  requestFailed: boolean;
  outcome: BingReadOutcome | null;
}): string | null {
  if (!input.includeBing) return null;
  if (input.requestFailed) return "searchPerformance.bingFailed";
  const { outcome } = input;
  if (!outcome || outcome.usable) return null;
  if (outcome.reason === "country_filter") {
    return "searchPerformance.bingFilterHidden";
  }
  if (outcome.reason === "brand_filter") return "bing.kpi.brandHidden";
  return "searchPerformance.bingFailed";
}

export type SideMetrics = {
  clicks: number;
  impressions: number;
  /** Percent, as both list endpoints send it. */
  ctr: number;
  position: number | null;
};

const MISSING = "—";

/**
 * The cells of one source in a combined row: formatted text under
 * `<prefix>Clicks` and the value under `<prefix>ClicksSort`. A source without
 * the row leaves dashes and null sort values, never zeros.
 */
export function sideCells(
  prefix: string,
  side: SideMetrics | null,
  locale: string,
): Record<string, string | number | null> {
  return {
    [`${prefix}Clicks`]: side ? formatInt(side.clicks, locale) : MISSING,
    [`${prefix}Impressions`]: side
      ? formatInt(side.impressions, locale)
      : MISSING,
    [`${prefix}Ctr`]: side ? formatPct(side.ctr, locale) : MISSING,
    [`${prefix}Position`]: side
      ? formatOptionalPosition(side.position, locale)
      : MISSING,
    [`${prefix}ClicksSort`]: side?.clicks ?? null,
    [`${prefix}ImpressionsSort`]: side?.impressions ?? null,
    [`${prefix}CtrSort`]: side?.ctr ?? null,
    [`${prefix}PositionSort`]: side?.position ?? null,
  };
}

/** The four figure columns of one source, in the order of the boards. */
export function sideColumns(
  prefix: string,
  group: string,
  labels: Record<"clicks" | "impressions" | "ctr" | "position", string>,
) {
  return (["clicks", "impressions", "ctr", "position"] as const).map(
    (name) => ({
      key: `${prefix}${name[0]!.toUpperCase()}${name.slice(1)}`,
      label: labels[name],
      align: "right" as const,
      group,
    }),
  );
}

/* ------------------------------------------------------------------ KPIs */

type Totals = Parameters<typeof searchConsoleKpis>[1];

/** A KPI cell with a Google and a Bing line (CTR and position). */
export type DuoKpi = {
  kind: "duo";
  key: string;
  label: string;
  google: Pick<OverviewKpi, "value" | "unit" | "change" | "tone">;
  bing: Pick<OverviewKpi, "value" | "unit" | "change" | "tone">;
};

/** A KPI cell with one number: the sum, and each source under it. */
export type SumKpi = {
  kind: "sum";
  key: string;
  label: string;
  value: string;
  change: string | null;
  tone: OverviewKpi["tone"];
  google: string;
  bing: string;
};

export type CombinedKpi = SumKpi | DuoKpi;

/**
 * The change of a sum from the changes of its two parts: each part's previous
 * value is recovered from its change, then the sums are compared. Null unless
 * both parts have a change.
 */
export function sumPercentDelta(
  google: { value: number; deltaPercent: number | null },
  bing: { value: number; deltaPercent: number | null },
): number | null {
  if (google.deltaPercent === null || bing.deltaPercent === null) return null;
  /* -100 % hides the previous value: there is nothing to recover. */
  if (google.deltaPercent <= -100 || bing.deltaPercent <= -100) return null;
  const before = (value: number, deltaPercent: number) =>
    value / (1 + deltaPercent / 100);
  const previous =
    before(google.value, google.deltaPercent) +
    before(bing.value, bing.deltaPercent);
  if (!(previous > 0)) return null;
  return ((google.value + bing.value - previous) / previous) * 100;
}

/** Bing's overview in the shape the Google KPI builder reads. */
export const bingAsTotals = (data: BingOverviewData): Totals => ({
  totalClicks: data.totalClicks,
  totalImpressions: data.totalImpressions,
  avgCtr: data.avgCtr,
  /* 0 reads as "no position" in the KPI builder. */
  avgPosition: data.avgPosition ?? 0,
  clicksDeltaPercent: data.clicksDeltaPercent,
  impressionsDeltaPercent: data.impressionsDeltaPercent,
  ctrDeltaPoints: data.ctrDeltaPoints,
  positionDelta: data.positionDelta,
});

/**
 * The strip of the combined overview: clicks and impressions as sums with the
 * split under them, click rate and position once per source. The sum needs
 * both daily totals; without them the cell says so with a dash.
 */
export function combinedKpis(
  t: DeltaTranslate,
  google: Totals,
  bing: Totals | null,
  locale: string,
  hasSum: boolean,
): CombinedKpi[] {
  const g = searchConsoleKpis(t, google, undefined, locale);
  const b = bing ? searchConsoleKpis(t, bing, undefined, locale) : null;
  const pick = (kpis: OverviewKpi[] | null, key: string) =>
    kpis?.find((kpi) => kpi.key === key) ?? null;
  const none = {
    value: MISSING,
    unit: undefined,
    change: null,
    tone: "neutral" as const,
  };

  const sum = (
    key: "clicks" | "impressions",
    total: "totalClicks" | "totalImpressions",
    delta: "clicksDeltaPercent" | "impressionsDeltaPercent",
  ): SumKpi => {
    const gk = pick(g, key)!;
    const text = (source: Totals) => formatInt(source[total], locale);
    const percent =
      hasSum && bing
        ? sumPercentDelta(
            { value: google[total], deltaPercent: google[delta] },
            { value: bing[total], deltaPercent: bing[delta] },
          )
        : null;
    return {
      kind: "sum",
      key,
      label: gk.label,
      value:
        hasSum && bing
          ? formatInt(google[total] + bing[total], locale)
          : MISSING,
      change: percent === null ? null : formatPercentDelta(percent, locale),
      tone: deltaTone(percent, { digits: 1 }),
      google: text(google),
      bing: bing ? text(bing) : MISSING,
    };
  };

  const duo = (key: "ctr" | "position"): DuoKpi => ({
    kind: "duo",
    key,
    label: pick(g, key)!.label,
    google: pick(g, key) ?? none,
    bing: pick(b, key) ?? none,
  });

  return [
    sum("clicks", "totalClicks", "clicksDeltaPercent"),
    sum("impressions", "totalImpressions", "impressionsDeltaPercent"),
    duo("ctr"),
    duo("position"),
  ];
}

/* ------------------------------------------------------------ chart, lists */

/** One point per day of the window; a day without data is a gap, not 0. */
export function dailyClickPoints(
  trend: readonly { date: string; clicks: number }[],
  window: { startDate: string; endDate: string },
) {
  return dailySeries(trend, window, (point) => point.clicks).map(
    (value, index) => ({ date: shiftIsoDay(window.startDate, index), value }),
  );
}

/**
 * The sum of the two daily series. A day only one source has stays a gap:
 * half a sum would read as a drop.
 */
export function summedClickPoints(
  google: readonly { date: string; value: number | null }[],
  bing: readonly { date: string; value: number | null }[],
) {
  const bingByDate = new Map(bing.map((point) => [point.date, point.value]));
  return google.map((point) => {
    const other = bingByDate.get(point.date) ?? null;
    return {
      date: point.date,
      value:
        point.value !== null && other !== null ? point.value + other : null,
    };
  });
}

export type CombinedPageRow = {
  id: string;
  url: string;
  path: string;
  secondary: string;
  /** Google clicks, formatted. */
  value: string;
  /** Bing clicks, formatted; a dash when Bing reported none. */
  bingValue: string;
};

/**
 * The top pages of Google with Bing's clicks beside them. A page Bing did not
 * report shows a dash, never 0. Bing-only pages are not added: the list is
 * Google's top list with a Bing column.
 */
export function combinedTopPages(
  google: readonly {
    id: string;
    url: string;
    path: string;
    secondary: string;
    value: string;
  }[],
  bing: readonly { url: string; pageId: string | null; clicks: number }[],
  locale: string,
): CombinedPageRow[] {
  return mergePageRows(google, bing).flatMap((row) =>
    row.google
      ? [
          {
            ...row.google,
            bingValue: row.bing ? formatInt(row.bing.clicks, locale) : MISSING,
          },
        ]
      : [],
  );
}

/* ------------------------------------------------------------ Bing strips */

/**
 * The KPI strip of the Bing source: clicks, impressions, click rate and
 * position from the daily totals. The position is weekly and says so. Without
 * an answer every cell keeps its label and says why.
 */
export function bingStrip(
  t: DeltaTranslate,
  state: SectionState,
  data: BingOverviewData | null,
  locale: string,
): SectionKpi[] {
  const keys = ["clicks", "impressions", "ctr", "position"] as const;
  if (state !== "ready" || !data) {
    const note = t(
      state === "failed" ? "searchConsole.loadFailed" : "searchConsole.loading",
      {},
    );
    return keys.map((key) => blankKpi(key, t(`bing.kpi.${key}`, {}), note));
  }
  return searchConsoleKpis(t, bingAsTotals(data), undefined, locale).map(
    (kpi) => ({
      ...kpi,
      /* No weekly position, no change to describe. */
      ...(kpi.key === "position"
        ? {
            note: t("bing.weekly", {}),
            ...(data.avgPosition === null
              ? { change: null, tone: "neutral" as const }
              : {}),
          }
        : {}),
    }),
  );
}

/** The crawl tiles under the strip: pages crawled, in index, errors, links. */
export function bingCrawlKpis(
  t: DeltaTranslate,
  data: BingOverviewData,
  locale: string,
): SectionKpi[] {
  return bingCrawlTiles(data.crawl, data.linkTotal, locale).map((tile) => ({
    key: tile.key,
    label: t(`bing.kpi.${tile.key}`, {}),
    value: tile.value,
    change: null,
    tone: "neutral" as const,
  }));
}
