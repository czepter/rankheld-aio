import * as dataforseoLocationRepo from "#server/repositories/dataforseo-location.repo";
import type { ProjectRow } from "#server/repositories/project.repo";
import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import {
  DEFAULT_SERP_LANGUAGE,
  DEFAULT_SERP_LOCATION_CODE,
} from "~~/shared/utils/serp-tracking-defaults";
import {
  KEYWORD_RESEARCH_LIMITS,
  KEYWORD_RESEARCH_SOURCES,
  type KeywordResearchCoverage,
  type KeywordResearchInput,
  type KeywordResearchLimit,
  type KeywordResearchMarket,
  type KeywordResearchSource,
} from "~~/shared/types/keyword-research";
import { isWildcardSeed, parseSeeds } from "~~/shared/utils/keyword-research";

import type { ProviderCallContext } from "#server/services/provider/types";

export type ResolvedMarket = KeywordResearchMarket & {
  coverage: KeywordResearchCoverage;
};

export type ResolvedSearch = {
  actor: Actor;
  project: ProjectRow;
  ctx: ProviderCallContext;
  seeds: string[];
  limit: KeywordResearchLimit;
  source: KeywordResearchSource;
  clickstream: boolean;
  groupVariants: boolean;
  market: ResolvedMarket;
};

/** What a search is, without the project: stored in the history and hashed. */
export type StoredSearchParams = {
  seeds: string[];
  locationCode: number;
  languageCode: string;
  limit: KeywordResearchLimit;
  source: KeywordResearchSource;
  clickstream: boolean;
  groupVariants: boolean;
};

const LANGUAGE_CODE = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;

function isLimit(value: unknown): value is KeywordResearchLimit {
  return (KEYWORD_RESEARCH_LIMITS as readonly unknown[]).includes(value);
}

function isSource(value: unknown): value is KeywordResearchSource {
  return (KEYWORD_RESEARCH_SOURCES as readonly unknown[]).includes(value);
}

/**
 * The market of a search: what the user picked (a country, or a region or city
 * inside one) and the country its research data comes from. `full` coverage
 * needs the country row to list the language in `labs_language_codes`; a
 * country that has not been synced counts as not covered.
 */
export async function resolveMarket(
  project: Pick<
    ProjectRow,
    "defaultSerpLocationCode" | "defaultSerpLanguageCode"
  >,
  input: Pick<KeywordResearchInput, "locationCode" | "languageCode">,
): Promise<ResolvedMarket> {
  const locationCode =
    typeof input.locationCode === "number"
      ? input.locationCode
      : (project.defaultSerpLocationCode ?? DEFAULT_SERP_LOCATION_CODE);
  if (!Number.isInteger(locationCode) || locationCode <= 0) {
    throw new ServiceError(400, "Invalid location", { code: "unknown_location" });
  }
  const location = await dataforseoLocationRepo.findByCode(locationCode);
  if (!location) {
    throw new ServiceError(400, "Unknown location", { code: "unknown_location" });
  }

  const requestedLanguage =
    typeof input.languageCode === "string" && input.languageCode.trim() !== ""
      ? input.languageCode.trim().toLowerCase()
      : (project.defaultSerpLanguageCode ??
        location.defaultLanguageCode ??
        DEFAULT_SERP_LANGUAGE);
  const languageCode = requestedLanguage.toLowerCase();
  if (!LANGUAGE_CODE.test(languageCode)) {
    throw new ServiceError(400, "Invalid language", { code: "invalid_language" });
  }

  const isCountry = location.locationType === "Country";
  const country = await dataforseoLocationRepo.findCountryWithCoverage(
    location.countryIsoCode,
  );
  const national = country ?? location;
  const covered = country?.labsLanguageCodes ?? null;

  return {
    locationCode,
    locationName: location.locationName,
    languageCode,
    nationalLocationCode: national.locationCode,
    nationalLocationName: national.locationName,
    isLocal: !isCountry,
    coverage: covered?.includes(languageCode) ? "full" : "basic",
  };
}

/**
 * Validates a search request and resolves its market. Order: ownership (404),
 * then input (400), then wildcard against coverage (422), so a foreign project
 * never learns anything from a validation message.
 */
export async function resolveSearch(
  actor: Actor,
  project: ProjectRow,
  input: KeywordResearchInput,
): Promise<ResolvedSearch> {
  const parsed = parseSeeds(input.seeds);
  if (!parsed.ok) {
    throw new ServiceError(parsed.status, parsed.message, { code: parsed.code });
  }

  const limit = input.limit ?? 150;
  if (!isLimit(limit)) {
    throw new ServiceError(400, "The number of results is 150, 300 or 500", {
      code: "invalid_limit",
    });
  }
  const source = input.source ?? "auto";
  if (!isSource(source)) {
    throw new ServiceError(400, "Unknown source", { code: "invalid_source" });
  }

  const market = await resolveMarket(project, input);
  if (parsed.seeds.some(isWildcardSeed) && market.coverage !== "full") {
    throw new ServiceError(
      422,
      "Wildcards need a market the data provider covers",
      { code: "wildcard_not_supported" },
    );
  }

  return {
    actor,
    project,
    ctx: {
      actor,
      projectCuid: project.cuid,
      feature: "keyword_research",
    },
    seeds: parsed.seeds,
    limit,
    source,
    clickstream: input.clickstream === true,
    groupVariants: input.groupVariants === true,
    market,
  };
}

export function storedParams(search: ResolvedSearch): StoredSearchParams {
  return {
    seeds: search.seeds,
    locationCode: search.market.locationCode,
    languageCode: search.market.languageCode,
    limit: search.limit,
    source: search.source,
    clickstream: search.clickstream,
    groupVariants: search.groupVariants,
  };
}
