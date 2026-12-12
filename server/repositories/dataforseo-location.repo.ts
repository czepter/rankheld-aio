import { and, asc, eq, ilike, inArray, ne, or, sql } from "drizzle-orm";

import { db, runInTransaction } from "#server/db";
import { dataforseoLocations } from "#server/db/schema.postgres";

export type DataForSeoLocationRow = {
  locationCode: number;
  locationName: string;
  countryIsoCode: string;
  locationType: string;
  defaultLanguageCode: string;
};

/** A location with the languages the provider's research data covers for it. */
export type DataForSeoLocationCoverageRow = DataForSeoLocationRow & {
  /**
   * The languages the research data covers, in the provider's spelling. An
   * empty list: the location is not covered. Null: the coverage was never
   * loaded, nobody knows.
   */
  labsLanguageCodes: string[] | null;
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

/**
 * The row research data comes from for an ISO code, with its coverage. Research
 * data is national, so a city or region asks its country. That is the country
 * row; Hong Kong and Taiwan are "Region" in the provider's research list, so a
 * row that carries coverage counts as well when no country row does.
 */
export async function findCountryWithCoverage(
  countryIsoCode: string,
): Promise<DataForSeoLocationCoverageRow | undefined> {
  const [row] = await db
    .select({
      ...SELECTION,
      labsLanguageCodes: dataforseoLocations.labsLanguageCodes,
    })
    .from(dataforseoLocations)
    .where(
      and(
        eq(dataforseoLocations.countryIsoCode, countryIsoCode),
        or(
          eq(dataforseoLocations.locationType, "Country"),
          sql`coalesce(cardinality(${dataforseoLocations.labsLanguageCodes}), 0) > 0`,
        ),
      ),
    )
    .orderBy(
      sql`(${dataforseoLocations.locationType} = 'Country') DESC`,
      asc(dataforseoLocations.locationCode),
    )
    .limit(1);
  return row;
}

/**
 * Replaces the research coverage: the given locations get their language
 * codes, every other location gets an empty list (not covered, as opposed to
 * NULL, never loaded). In one transaction, so a failed sync leaves the old
 * coverage in place.
 */
export async function replaceLabsLanguageCodes(
  coverage: { locationCode: number; languageCodes: string[] }[],
): Promise<void> {
  await runInTransaction(async () => {
    await db
      .update(dataforseoLocations)
      .set({ labsLanguageCodes: [] });
    for (let i = 0; i < coverage.length; i += 200) {
      const batch = coverage
        .slice(i, i + 200)
        .map((row) => ({ location_code: row.locationCode, codes: row.languageCodes }));
      await db.execute(sql`
        UPDATE dataforseo_locations AS l
        SET labs_language_codes = ARRAY(SELECT jsonb_array_elements_text(v.codes))
        FROM jsonb_to_recordset(${JSON.stringify(batch)}::jsonb)
          AS v(location_code integer, codes jsonb)
        WHERE l.location_code = v.location_code
      `);
    }
  });
}

/**
 * Fills the coverage of locations that have none (NULL) from a list, and marks
 * the ones the list does not name as not covered. A location that already has a
 * value, whether loaded live or covered by an earlier list, is left alone: an
 * older built-in list must never overwrite a good one.
 */
export async function fillMissingLabsLanguageCodes(
  coverage: { locationCode: number; languageCodes: string[] }[],
): Promise<void> {
  await runInTransaction(async () => {
    for (let i = 0; i < coverage.length; i += 200) {
      const batch = coverage
        .slice(i, i + 200)
        .map((row) => ({ location_code: row.locationCode, codes: row.languageCodes }));
      await db.execute(sql`
        UPDATE dataforseo_locations AS l
        SET labs_language_codes = ARRAY(SELECT jsonb_array_elements_text(v.codes))
        FROM jsonb_to_recordset(${JSON.stringify(batch)}::jsonb)
          AS v(location_code integer, codes jsonb)
        WHERE l.location_code = v.location_code
          AND l.labs_language_codes IS NULL
      `);
    }
    await db
      .update(dataforseoLocations)
      .set({ labsLanguageCodes: [] })
      .where(sql`${dataforseoLocations.labsLanguageCodes} IS NULL`);
  });
}

/** Whether some location has never had its research coverage loaded. */
export async function hasLocationsWithoutCoverage(): Promise<boolean> {
  const [row] = await db
    .select({ one: sql<number>`1` })
    .from(dataforseoLocations)
    .where(sql`${dataforseoLocations.labsLanguageCodes} IS NULL`)
    .limit(1);
  return row !== undefined;
}
