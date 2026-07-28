import { and, asc, eq, ilike, ne } from "drizzle-orm";

import { db } from "#server/db";
import { dataforseoLocations } from "#server/db/schema.postgres";

export type DataForSeoLocationRow = {
  locationCode: number;
  locationName: string;
  countryIsoCode: string;
  locationType: string;
  defaultLanguageCode: string;
};

const SELECTION = {
  locationCode: dataforseoLocations.locationCode,
  locationName: dataforseoLocations.locationName,
  countryIsoCode: dataforseoLocations.countryIsoCode,
  locationType: dataforseoLocations.locationType,
  defaultLanguageCode: dataforseoLocations.defaultLanguageCode,
};

/** A single cached DataForSEO location by its numeric location code. */
export async function findByCode(
  locationCode: number,
): Promise<DataForSeoLocationRow | undefined> {
  const [row] = await db
    .select(SELECTION)
    .from(dataforseoLocations)
    .where(eq(dataforseoLocations.locationCode, locationCode))
    .limit(1);

  return row;
}

/** Every cached location whose type is exactly "Country", alphabetical by name. */
export async function listCountries(): Promise<DataForSeoLocationRow[]> {
  return db
    .select(SELECTION)
    .from(dataforseoLocations)
    .where(eq(dataforseoLocations.locationType, "Country"))
    .orderBy(asc(dataforseoLocations.locationName));
}

/**
 * Sub-country locations (region/city/etc — anything that isn't itself a
 * "Country" row) within a given country whose name contains `query`,
 * case-insensitively, alphabetical by name, capped at `limit`.
 */
export async function search(
  countryIsoCode: string,
  query: string,
  limit: number,
): Promise<DataForSeoLocationRow[]> {
  return db
    .select(SELECTION)
    .from(dataforseoLocations)
    .where(
      and(
        eq(dataforseoLocations.countryIsoCode, countryIsoCode),
        ne(dataforseoLocations.locationType, "Country"),
        ilike(dataforseoLocations.locationName, `%${query}%`),
      ),
    )
    .orderBy(asc(dataforseoLocations.locationName))
    .limit(limit);
}
