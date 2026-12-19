/*
 * What a combined Search Performance list says besides its rows. The rows are
 * the Google rows whatever the source; only the meta of the answer differs.
 */

import type { BingWeeks } from "~~/shared/types/bing";
import type { SearchPerformanceBingMeta } from "~~/shared/types/search-performance";

/**
 * The i18n key of the notice that says why Bing figures are missing although
 * they were asked for; null while they show, while the answer is loading, or
 * when Bing was not asked.
 */
export function combinedNoticeKey(input: {
  includeBing: boolean;
  requestFailed: boolean;
  meta: SearchPerformanceBingMeta | null | undefined;
}): string | null {
  if (!input.includeBing) return null;
  if (input.requestFailed) return "searchPerformance.bingFailed";
  const reason = input.meta?.excludedReason;
  if (reason === "country_filter") return "searchPerformance.bingFilterHidden";
  if (reason === "brand_filter") return "bing.kpi.brandHidden";
  return null;
}

/** The whole Bing weeks the answer counted; null when Bing was not read. */
export function combinedWeeks(input: {
  includeBing: boolean;
  meta: SearchPerformanceBingMeta | null | undefined;
}): BingWeeks | null {
  if (!input.includeBing) return null;
  return input.meta?.weeks ?? null;
}
