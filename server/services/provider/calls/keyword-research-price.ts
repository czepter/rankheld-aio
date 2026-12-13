import {
  ADS_LIVE_TASK_USD,
  ADS_VOLUME_KEYWORDS_PER_CALL,
  LABS_CLICKSTREAM_FACTOR,
  LABS_ROW_USD,
  LABS_TASK_USD,
} from "~~/shared/utils/serp-cost-prices";
import { roundUsd } from "~~/shared/utils/serp-cost-estimate";
import { adsKeywordProblem } from "~~/shared/utils/ads-keyword";

export { keywordWithinLimits } from "~~/shared/utils/ads-keyword";

/**
 * Prices and limits of the keyword research calls, apart from the gateway so
 * they can be used (and tested) without a database.
 */

/**
 * Labs price: one task plus every returned row, doubled with clickstream. The
 * rows are asked for, not known, so the expected price is the full limit and
 * the worst case is the same: a Labs call is not retried after a billed answer.
 */
export function labsPriceUsd(rows: number, clickstream: boolean): number {
  return roundUsd(
    (LABS_TASK_USD + LABS_ROW_USD * rows) *
      (clickstream ? LABS_CLICKSTREAM_FACTOR : 1),
  );
}

/** USD for the Google Ads search volume calls of `keywordCount` keywords. */
export function adsVolumePriceUsd(keywordCount: number): number {
  return roundUsd(
    Math.ceil(keywordCount / ADS_VOLUME_KEYWORDS_PER_CALL) * ADS_LIVE_TASK_USD,
  );
}

/** Whether the Google Ads endpoints would take this keyword. */
export function adsAcceptsKeyword(keyword: string): boolean {
  return adsKeywordProblem(keyword) === null;
}
