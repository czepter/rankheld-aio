import * as dataforseoLanguageRepo from "#server/repositories/dataforseo-language.repo";
import * as dataforseoLocationRepo from "#server/repositories/dataforseo-location.repo";
import type {
  DataForSeoLanguageDto,
  DataForSeoLocationDto,
} from "~~/shared/types/dataforseo";

const SEARCH_RESULT_LIMIT = 25;

export async function listLanguages(): Promise<DataForSeoLanguageDto[]> {
  return dataforseoLanguageRepo.listAllOrderedByName();
}

export async function getLocationByCode(
  locationCode: number,
): Promise<DataForSeoLocationDto | null> {
  const row = await dataforseoLocationRepo.findByCode(locationCode);
  return row ?? null;
}

export async function listCountries(): Promise<DataForSeoLocationDto[]> {
  return dataforseoLocationRepo.listCountries();
}

/**
 * Empty inputs short-circuit before touching the database — mirrors the
 * adapter's original guard (no country code, or a search term under 2
 * characters, both return no results rather than running a query).
 */
export async function searchLocations(
  countryIsoCode: string,
  query: string,
): Promise<DataForSeoLocationDto[]> {
  if (!countryIsoCode || query.length < 2) {
    return [];
  }

  return dataforseoLocationRepo.search(
    countryIsoCode,
    query,
    SEARCH_RESULT_LIMIT,
  );
}
