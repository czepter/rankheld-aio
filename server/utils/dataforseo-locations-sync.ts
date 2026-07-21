import { sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  dataforseoLanguages,
  dataforseoLocations,
} from "#server/db/schema.postgres";
import {
  fetchDataForSeoLanguages,
  fetchDataForSeoLocations,
} from "#server/workers/lib/serp/dataforseo";
import { deriveDefaultLanguageCode } from "./country-language-fallback";

const UPSERT_BATCH_SIZE = 500;

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

/**
 * Refresh the cached DataForSEO location/language reference tables. Called
 * from the admin-manual trigger and the monthly cron schedule (see
 * worker-task-schedules.ts) — these lists barely change, so both paths share
 * this one full-replace-via-upsert routine rather than a diffing sync.
 */
export async function syncDataForSeoLocationsAndLanguages(): Promise<{
  locationsUpserted: number;
  languagesUpserted: number;
}> {
  const [locations, languages] = await Promise.all([
    fetchDataForSeoLocations(),
    fetchDataForSeoLanguages(),
  ]);

  for (const batch of chunk(locations, UPSERT_BATCH_SIZE)) {
    if (batch.length === 0) continue;
    await db
      .insert(dataforseoLocations)
      .values(
        batch.map((row) => ({
          locationCode: row.locationCode,
          locationName: row.locationName,
          locationCodeParent: row.locationCodeParent,
          countryIsoCode: row.countryIsoCode,
          locationType: row.locationType,
          defaultLanguageCode: deriveDefaultLanguageCode(row.countryIsoCode),
        })),
      )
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

  for (const batch of chunk(languages, UPSERT_BATCH_SIZE)) {
    if (batch.length === 0) continue;
    await db
      .insert(dataforseoLanguages)
      .values(batch)
      .onConflictDoUpdate({
        target: dataforseoLanguages.languageCode,
        set: {
          languageName: sql`excluded.language_name`,
          updatedAt: sql`now()`,
        },
      });
  }

  return {
    locationsUpserted: locations.length,
    languagesUpserted: languages.length,
  };
}
