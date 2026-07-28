import {
  isSerpKeywordDevice,
  type SerpKeywordDevice,
} from "~~/shared/utils/serp-keyword-normalize";

/**
 * SERP domain constants and small pure helpers, relocated unchanged from
 * server/utils/serp-keywords.ts (Task 5 of the sub-project 4 plan). German-
 * first defaults (product default locale). location_code 2276 = Germany.
 */

export const DEFAULT_SERP_LOCATION_CODE = 2276;
export const DEFAULT_SERP_LANGUAGE = "de";
export const DEFAULT_SERP_DEVICE: SerpKeywordDevice = "desktop";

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
