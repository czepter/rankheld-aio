import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";

import { db } from "#server/db";
import { dataforseoLocations } from "#server/db/schema.postgres";
import {
  setDataForSeoTransport,
  type DataForSeoTransport,
} from "#server/infra/provider/dataforseo-http";
import * as locationRepo from "#server/repositories/dataforseo-location.repo";
import { describeIntegration, withCleanDb } from "#server/test/harness";

import { syncDataForSeoLocationsAndLanguages } from "../locations-sync";

const ok = (result: unknown[]) => ({
  status: 200,
  json: { status_code: 20000, tasks: [{ status_code: 20000, result }] },
});

let labsFails = false;
const requested: string[] = [];

const transport: DataForSeoTransport = async (request) => {
  const path = new URL(request.url).pathname;
  requested.push(path);
  if (path === "/v3/serp/google/locations") {
    return ok([
      { location_code: 2276, location_name: "Germany", location_code_parent: null, country_iso_code: "DE", location_type: "Country" },
      { location_code: 1003846, location_name: "Jena,Germany", location_code_parent: 2276, country_iso_code: "DE", location_type: "City" },
      { location_code: 2604, location_name: "Peru", location_code_parent: null, country_iso_code: "PE", location_type: "Country" },
    ]);
  }
  if (path === "/v3/serp/google/languages") {
    return ok([{ language_code: "de", language_name: "German" }]);
  }
  if (path === "/v3/dataforseo_labs/locations_and_languages") {
    if (labsFails) return { status: 500, json: null };
    return ok([
      {
        location_code: 2276,
        location_name: "Germany",
        country_iso_code: "DE",
        location_type: "Country",
        available_languages: [
          { language_name: "German", language_code: "de", available_sources: ["google"] },
          { language_name: "English", language_code: "EN" },
        ],
      },
      { location_code: 999999, available_languages: [{ language_code: "xx" }] },
    ]);
  }
  throw new Error(`unexpected path ${path}`);
};

beforeEach(() => {
  labsFails = false;
  requested.length = 0;
  process.env.DATAFORSEO_LOGIN = "test-login";
  process.env.DATAFORSEO_PASSWORD = "test-password";
  setDataForSeoTransport(transport);
});

afterEach(() => {
  setDataForSeoTransport(null);
});

const coverageOf = async (code: number) =>
  (
    await db
      .select({ codes: dataforseoLocations.labsLanguageCodes })
      .from(dataforseoLocations)
      .where(eq(dataforseoLocations.locationCode, code))
  )[0]?.codes;

describeIntegration("locations sync: research coverage", () => {
  it("stores the languages the research data covers per location", async () => {
    await withCleanDb(async () => {
      const result = await syncDataForSeoLocationsAndLanguages();

      expect(result.labsLocationsCovered).toBe(2);
      expect(await coverageOf(2276)).toEqual(["de", "en"]);
      // Not in the research list: not covered.
      expect(await coverageOf(2604)).toBeNull();
      expect(await coverageOf(1003846)).toBeNull();
      const country = await locationRepo.findCountryWithCoverage("DE");
      expect(country).toMatchObject({ locationCode: 2276, labsLanguageCodes: ["de", "en"] });
    });
  });

  it("takes coverage away from a location the provider no longer lists", async () => {
    await withCleanDb(async () => {
      await syncDataForSeoLocationsAndLanguages();
      await locationRepo.replaceLabsLanguageCodes([{ locationCode: 2604, languageCodes: ["es"] }]);

      expect(await coverageOf(2276)).toBeNull();
      expect(await coverageOf(2604)).toEqual(["es"]);
    });
  });

  it("keeps the old coverage and still syncs the lists when the research list fails", async () => {
    await withCleanDb(async () => {
      await syncDataForSeoLocationsAndLanguages();
      labsFails = true;

      const result = await syncDataForSeoLocationsAndLanguages();

      expect(result.locationsUpserted).toBe(3);
      expect(result.labsLocationsCovered).toBeNull();
      expect(await coverageOf(2276)).toEqual(["de", "en"]);
    });
  });

  it("does not wipe coverage when a sync upserts locations again", async () => {
    await withCleanDb(async () => {
      await syncDataForSeoLocationsAndLanguages();
      labsFails = true;
      await syncDataForSeoLocationsAndLanguages();
      expect(await coverageOf(2276)).toEqual(["de", "en"]);
    });
  });
});
