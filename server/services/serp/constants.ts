import { instanceSerpDepth } from "#server/infra/serp-depth";
import {
  isSerpKeywordDevice,
  type SerpKeywordDevice,
} from "~~/shared/utils/serp-keyword-normalize";

/**
 * SERP domain constants and small pure helpers, relocated unchanged from
 * server/utils/serp-keywords.ts (Task 5 of the sub-project 4 plan). German-
 * first defaults (product default locale). location_code 2276 = Germany.
 */

import {
  DEFAULT_SERP_DEVICE,
  DEFAULT_SERP_LANGUAGE,
  DEFAULT_SERP_LOCATION_CODE,
} from "~~/shared/utils/serp-tracking-defaults";

export {
  DEFAULT_SERP_DEVICE,
  DEFAULT_SERP_LANGUAGE,
  DEFAULT_SERP_LOCATION_CODE,
};

export function projectDomain(rootUrl: string): string {
  try {
    return new URL(rootUrl).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return rootUrl
      .replace(/^https?:\/\//, "")
      .replace(/^www\./, "")
      .split("/")[0]!
      .toLowerCase();
  }
}

export type SerpKeywordUnitInput = {
  locationCode: number;
  languageCode: string;
  device: SerpKeywordDevice;
};

export function resolveUnitInput(opts?: {
  locationCode?: number;
  languageCode?: string;
  device?: string;
}): SerpKeywordUnitInput {
  return {
    locationCode:
      typeof opts?.locationCode === "number"
        ? opts.locationCode
        : DEFAULT_SERP_LOCATION_CODE,
    languageCode: opts?.languageCode || DEFAULT_SERP_LANGUAGE,
    device: isSerpKeywordDevice(opts?.device)
      ? opts.device
      : DEFAULT_SERP_DEVICE,
  };
}

/**
 * The instance depth (organic positions) per SERP task. An account's own value
 * (RANKH-106) comes first: resolve the depth that applies with
 * `effectiveSerpDepth` (server/services/serp/depth.ts), never with this alone.
 * 20 is enough for own-rank tracking; 100 raises the per-SERP cost roughly tenfold. Environment-driven so
 * it can be raised without a deploy — and recorded per measurement
 * (`serp_measurements.depth_requested`) so a change is visible afterwards.
 */
export const DEFAULT_SERP_DEPTH = instanceSerpDepth();

/** Task-level retries for a partial/failed/empty measurement (spec: 2). */
export const SERP_MEASUREMENT_MAX_RETRIES = (() => {
  const value = Number(process.env.SERP_MEASUREMENT_MAX_RETRIES);
  return Number.isInteger(value) && value >= 0 ? value : 2;
})();

/** Backoff before retry n (1-based): 5 min, 10 min, 20 min, ... */
export function serpRetryDelayMs(retryNumber: number): number {
  return 5 * 60 * 1000 * 2 ** Math.max(0, retryNumber - 1);
}
