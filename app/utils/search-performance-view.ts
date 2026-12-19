/*
 * What the combined Search Performance list pages show: which columns a list
 * has and how a missing side reads. Pure.
 */

import type { BingReadOutcome } from "./bing-section";
import {
  formatInt,
  formatOptionalPosition,
  formatPct,
} from "./prototype-format";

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
