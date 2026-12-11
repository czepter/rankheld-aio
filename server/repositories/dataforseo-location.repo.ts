import { and, asc, eq, ilike, inArray, ne, sql } from "drizzle-orm";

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

/** The cached locations among `locationCodes`; unknown codes are left out. */
export async function listByCodes(
  locationCodes: number[],
): Promise<DataForSeoLocationRow[]> {
  if (locationCodes.length === 0) return [];

  return db
    .select(SELECTION)
    .from(dataforseoLocations)
    .where(inArray(dataforseoLocations.locationCode, locationCodes));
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

export type DataForSeoLocationUpsert = {
  locationCode: number;
  locationName: string;
  locationCodeParent: number | null;
  countryIsoCode: string;
  locationType: string;
  defaultLanguageCode: string;
};

/**
 * Insert-or-replace a batch of reference locations, keyed on `location_code`.
 * Split out of server/utils/dataforseo-locations-sync.ts (spec 5.1);
 * batching stays with the caller, which owns the batch size.
 */
export async function upsertMany(
  rows: DataForSeoLocationUpsert[],
): Promise<void> {
  if (rows.length === 0) return;

  await db
    .insert(dataforseoLocations)
    .values(rows)
    .onConflictDoUpdate({
      target: dataforseoLocations.locationCode,
      set: {
        locationName: sql`excluded.location_name`,
        locationCodeParent: sql`excluded.location_code_parent`,
        countryIsoCode: sql`excluded.country_iso_code`,
        locationType: sql`excluded.location_type`,
        defaultLanguageCode: sql`excluded.default_language_code`,
        updatedAt: sql`now()`,
      },
    });
}
