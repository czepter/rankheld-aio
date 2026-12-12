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
import {
  canonicalLanguageCode,
  sameLanguageCode,
} from "~~/shared/utils/language-code";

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

/** `de`, `zh-TW`, `sr-Latn`: the provider's spelling, checked case-insensitively. */
const LANGUAGE_CODE = /^[A-Za-z]{2,3}(-[A-Za-z]{2,4})?$/;

function isLimit(value: unknown): value is KeywordResearchLimit {
  return (KEYWORD_RESEARCH_LIMITS as readonly unknown[]).includes(value);
}

/** Largest value of a Postgres `integer`, the type of `location_code`. */
export const MAX_LOCATION_CODE = 2_147_483_647;

function isSource(value: unknown): value is KeywordResearchSource {
  return (KEYWORD_RESEARCH_SOURCES as readonly unknown[]).includes(value);
}

/**
 * The market of a search: what the user picked (a country, or a region or city
 * inside one) and the country its research data comes from. `full` coverage
 * needs the country row to list the language in `labs_language_codes`; a
 * country the list does not name is `basic`. A country whose coverage was
 * never loaded (the locations sync has not run) is `unknown`: it runs as
 * `basic`, but is reported as unknown, because nobody has said it is
 * uncovered.
 *
 * The language keeps the provider's spelling (`zh-TW`). It is matched against
 * the coverage list without regard to case and written back the way that list
 * spells it.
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
  // A location code is a 32-bit integer in the database: a larger number would
  // reach Postgres as an out-of-range value and answer 500.
  if (
    !Number.isInteger(locationCode) ||
    locationCode <= 0 ||
    locationCode > MAX_LOCATION_CODE
  ) {
    throw new ServiceError(400, "Invalid location", { code: "unknown_location" });
  }
  const location = await dataforseoLocationRepo.findByCode(locationCode);
  if (!location) {
    throw new ServiceError(400, "Unknown location", { code: "unknown_location" });
  }

  const requestedLanguage =
    typeof input.languageCode === "string" && input.languageCode.trim() !== ""
      ? input.languageCode.trim()
      : (project.defaultSerpLanguageCode ??
        location.defaultLanguageCode ??
        DEFAULT_SERP_LANGUAGE);
  if (!LANGUAGE_CODE.test(requestedLanguage)) {
    throw new ServiceError(400, "Invalid language", { code: "invalid_language" });
  }

  // Research data is national. Hong Kong and Taiwan are "Region" in the
  // provider's research list but countries in ours; the lookup takes either.
  const country = await dataforseoLocationRepo.findCountryWithCoverage(
    location.countryIsoCode,
  );
  const national = country ?? location;
  const covered = country?.labsLanguageCodes ?? null;
  const match = covered?.find((code) => sameLanguageCode(code, requestedLanguage));

  return {
    locationCode,
    locationName: location.locationName,
    languageCode: match ?? canonicalLanguageCode(requestedLanguage),
    nationalLocationCode: national.locationCode,
    nationalLocationName: national.locationName,
    isLocal: national.locationCode !== location.locationCode,
    coverage: covered === null ? "unknown" : match ? "full" : "basic",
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
      market.coverage === "unknown"
        ? "Wildcards need to know which markets the data provider covers; that list has not been loaded yet"
        : "Wildcards need a market the data provider covers",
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
