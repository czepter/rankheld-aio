import * as dataforseoLanguageRepo from "#server/repositories/dataforseo-language.repo";
import * as dataforseoLocationRepo from "#server/repositories/dataforseo-location.repo";
import { deriveDefaultLanguageCode } from "#server/utils/country-language-fallback";
import { componentLogger } from "#server/infra/logger";
import {
  fetchDataForSeoLabsCoverage,
  fetchDataForSeoLanguages,
  fetchDataForSeoLocations,
} from "#server/workers/lib/serp/dataforseo";

const log = componentLogger("dataforseoLocationsSync");

/**
 * Split out of server/utils/dataforseo-locations-sync.ts (spec 5.1). The two
 * upserts moved to dataforseo-location.repo.ts / dataforseo-language.repo.ts;
 * the fetch, the batching and the `deriveDefaultLanguageCode` mapping are
 * unchanged.
 */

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
  /** Locations with research (Labs) coverage; null when that list could not be read. */
  labsLocationsCovered: number | null;
}> {
  const [locations, languages] = await Promise.all([
    fetchDataForSeoLocations(),
    fetchDataForSeoLanguages(),
  ]);

  for (const batch of chunk(locations, UPSERT_BATCH_SIZE)) {
    await dataforseoLocationRepo.upsertMany(
      batch.map((row) => ({
        locationCode: row.locationCode,
        locationName: row.locationName,
        locationCodeParent: row.locationCodeParent,
        countryIsoCode: row.countryIsoCode,
        locationType: row.locationType,
        defaultLanguageCode: deriveDefaultLanguageCode(row.countryIsoCode),
      })),
    );
  }

  for (const batch of chunk(languages, UPSERT_BATCH_SIZE)) {
    await dataforseoLanguageRepo.upsertMany(batch);
  }

  // Which markets the research data covers (RANKH-49). A failure here keeps
  // the old coverage: the two lists above are still worth having.
  let labsLocationsCovered: number | null = null;
  try {
    const coverage = await fetchDataForSeoLabsCoverage();
    if (coverage.length > 0) {
      await dataforseoLocationRepo.replaceLabsLanguageCodes(coverage);
      labsLocationsCovered = coverage.length;
    }
  } catch (error) {
    log.warn({ err: error }, "could not read the research coverage list");
  }

  return {
    locationsUpserted: locations.length,
    languagesUpserted: languages.length,
    labsLocationsCovered,
  };
}
