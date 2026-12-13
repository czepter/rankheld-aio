import { ServiceError } from "#server/services/errors";
import {
  DISCOVERY_DOMAIN_LIMIT,
  DISCOVERY_RESULT_TYPES,
  type DiscoveryResultType,
} from "~~/shared/types/competitor-research";
import { SERP_COMPETITORS_LIMITS } from "~~/shared/utils/competitor-research-prices";
import { normalizeSerpKeyword } from "~~/shared/utils/serp-keyword-normalize";

/**
 * What a `serp_competitors` request looks like on the wire (RANKH-53). Pure, so
 * the mapping is tested without a database.
 *
 * UNVERIFIED (read from the endpoint docs through a summary, never exercised
 * against a live account): the field names below and the keyword limit.
 * Nothing is sent that the page says the provider refuses: more keywords than
 * `maxKeywordsPerRequest`, no keywords, no result type, a result type outside
 * the four it lists.
 */

export type SerpCompetitorsParams = {
  keywords: readonly string[];
  locationCode: number;
  languageCode: string;
  itemTypes: readonly DiscoveryResultType[];
};

export type SerpCompetitorsRequest = {
  keywords: string[];
  location_code: number;
  language_code: string;
  item_types: string[];
  limit: number;
  offset: number;
};

function refuse(code: string, message: string): never {
  throw new ServiceError(400, message, { code });
}

/**
 * Keywords normalised, distinct and sorted (their order is not part of the
 * question, so it is not part of the cache key); result types distinct and
 * sorted; the language code exactly as given, its case is part of the code.
 */
export function buildSerpCompetitorsRequest(
  p: SerpCompetitorsParams,
): SerpCompetitorsRequest {
  const keywords = [
    ...new Set(
      p.keywords
        .map((keyword) => normalizeSerpKeyword(keyword))
        .filter(Boolean),
    ),
  ].sort();
  if (keywords.length === 0)
    refuse("invalid_keywords", "Enter at least one keyword");
  if (keywords.length > SERP_COMPETITORS_LIMITS.maxKeywordsPerRequest) {
    refuse(
      "too_many_keywords",
      `At most ${SERP_COMPETITORS_LIMITS.maxKeywordsPerRequest} keywords per request`,
    );
  }
  const itemTypes = [...new Set(p.itemTypes)].sort();
  if (
    itemTypes.length === 0 ||
    itemTypes.some((type) => !DISCOVERY_RESULT_TYPES.includes(type))
  ) {
    refuse("invalid_result_types", "Choose at least one known result type");
  }
  const languageCode = p.languageCode.trim();
  if (languageCode === "" || !Number.isInteger(p.locationCode)) {
    refuse("invalid_market", "A market needs a location and a language");
  }
  return {
    keywords,
    location_code: p.locationCode,
    language_code: languageCode,
    item_types: itemTypes,
    limit: Math.min(
      DISCOVERY_DOMAIN_LIMIT,
      SERP_COMPETITORS_LIMITS.maxRowsPerRequest,
    ),
    offset: 0,
  };
}
