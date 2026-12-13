import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";

import { db } from "#server/db";
import { trackedKeywords, user } from "#server/db/schema.postgres";
import {
  makeDataforseoLanguage,
  makeDataforseoLocation,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { CostAboveMaxError } from "#server/services/provider/errors";
import { SpendLimitReachedError } from "#server/services/spend/errors";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import {
  addSerpKeywordsForMcp,
  listSerpKeywordsForMcp,
  searchSerpLocationsForMcp,
} from "../mcp-keywords";

vi.mock("#server/emails/send", () => ({
  sendEmail: vi.fn(async () => undefined),
}));

async function seed() {
  await makeDataforseoLanguage({ languageCode: "de", languageName: "German" });
  await makeDataforseoLanguage({ languageCode: "fr", languageName: "French" });
  await makeDataforseoLocation({
    locationCode: 2276,
    locationName: "Germany",
    countryIsoCode: "DE",
    locationType: "Country",
    defaultLanguageCode: "de",
  });
  await makeDataforseoLocation({
    locationCode: 2250,
    locationName: "France",
    countryIsoCode: "FR",
    locationType: "Country",
    defaultLanguageCode: "fr",
  });
  await makeDataforseoLocation({
    locationCode: 1004437,
    locationName: "Jena,Thuringia,Germany",
    countryIsoCode: "DE",
    locationType: "City",
    defaultLanguageCode: "de",
  });
  const owner = await makeUser({ id: "mcpkw-owner" });
  const project = await makeProject({
    userId: owner.id,
    cuid: "mcpkw-project",
    rootUrl: "https://mcpkw.example.com",
  });
  return { owner, project };
}

describeIntegration("MCP SERP keywords", () => {
  it("adds keywords for a city and lists them with the location name", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      const base = { userId: owner.id, projectCuid: project.cuid };

      const added = await addSerpKeywordsForMcp({
        ...base,
        keywords: ["Fotograf Jena", "fotograf  jena"],
        locationCode: 1004437,
        device: "mobile",
        fetchFrequency: "high",
      });

      expect(added).toMatchObject({
        status: "added",
        result: { created: 1, skipped: 1 },
        unit: {
          locationCode: 1004437,
          locationName: "Jena,Thuringia,Germany",
          languageCode: "de",
          device: "mobile",
          fetchFrequency: "high",
        },
      });
      expect((await listSerpKeywordsForMcp(base)).keywords).toMatchObject([
        {
          keyword: "Fotograf Jena",
          locationName: "Jena,Thuringia,Germany",
          device: "mobile",
          fetchFrequency: "high",
          active: true,
        },
      ]);
    });
  });

  it("takes the other location's language, else the project's", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      const base = { userId: owner.id, projectCuid: project.cuid };

      expect(
        await addSerpKeywordsForMcp({ ...base, keywords: ["a"] }),
      ).toMatchObject({
        unit: { locationCode: 2276, languageCode: "de", device: "desktop" },
      });
      expect(
        await addSerpKeywordsForMcp({
          ...base,
          keywords: ["b"],
          locationCode: 2250,
        }),
      ).toMatchObject({ unit: { languageCode: "fr" } });
    });
  });

  it("writes nothing for unknown codes or a foreign project", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      const base = {
        userId: owner.id,
        projectCuid: project.cuid,
        keywords: ["a"],
      };

      expect(
        await addSerpKeywordsForMcp({ ...base, locationCode: 999 }),
      ).toEqual({ status: "unknown_location_code", locationCode: 999 });
      expect(
        await addSerpKeywordsForMcp({ ...base, languageCode: "xx" }),
      ).toEqual({ status: "unknown_language_code", languageCode: "xx" });
      const stranger = await makeUser({ id: "mcpkw-stranger" });
      await expect(
        addSerpKeywordsForMcp({ ...base, userId: stranger.id }),
      ).rejects.toMatchObject({ statusCode: 404 });

      expect(
        await db
          .select()
          .from(trackedKeywords)
          .where(eq(trackedKeywords.projectId, project.id)),
      ).toEqual([]);
    });
  });

  it("refuses an add above maxCostUsd and writes nothing", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();

      await expect(
        addSerpKeywordsForMcp({
          userId: owner.id,
          projectCuid: project.cuid,
          keywords: ["fotograf jena"],
          maxCostUsd: 0,
        }),
      ).rejects.toBeInstanceOf(CostAboveMaxError);
      expect(await db.select().from(trackedKeywords)).toHaveLength(0);
    });
  });

  it("holds an add back at the ad hoc ceiling of a project limit", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      await db
        .insert(user)
        .values({
          id: "mcpkw-admin",
          name: "Admin",
          email: "mcpkw-admin@example.com",
          emailVerified: true,
          role: "admin",
        })
        .onConflictDoNothing();
      // A limit below the price of one first measurement: the add must stop
      // before anything is created, like the web route.
      await updateInstanceSettings("mcpkw-admin", {
        "spend.projectMonthlyDefaultUsd": 0.01,
      } as never);

      await expect(
        addSerpKeywordsForMcp({
          userId: owner.id,
          projectCuid: project.cuid,
          keywords: ["fotograf jena"],
        }),
      ).rejects.toBeInstanceOf(SpendLimitReachedError);
      expect(await db.select().from(trackedKeywords)).toHaveLength(0);
    });
  });

  it("searches countries and cities", async () => {
    await withCleanDb(async () => {
      await seed();

      const countries = await searchSerpLocationsForMcp({ query: "germ" });
      expect(countries.locations.map((l) => l.locationCode)).toEqual([2276]);

      const cities = await searchSerpLocationsForMcp({
        countryIsoCode: "de",
        query: "jena",
      });
      expect(cities.locations.map((l) => l.locationCode)).toEqual([1004437]);
    });
  });
});
