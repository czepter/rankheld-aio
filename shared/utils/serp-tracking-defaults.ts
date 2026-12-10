import type { SerpFetchFrequency } from "./serp-fetch-frequency";
import type { SerpKeywordDevice } from "./serp-keyword-normalize";

/**
 * What a tracked keyword gets when neither the request, the project nor the
 * account says otherwise. One source for the server's resolution chain and the
 * settings page that shows these as the selected value. German-first (product
 * default locale); location_code 2276 = Germany.
 */
export const DEFAULT_SERP_LOCATION_CODE = 2276;
export const DEFAULT_SERP_LANGUAGE = "de";
export const DEFAULT_SERP_DEVICE: SerpKeywordDevice = "desktop";
export const DEFAULT_SERP_FETCH_FREQUENCY: SerpFetchFrequency = "medium";
