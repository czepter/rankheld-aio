// Biggest changes and the country list against a real Postgres.
// TEST_DATABASE_URL only.

import { expect, it } from "vitest";

import {
  makeDaily,
  makeDailyCountry,
  makeDailyPage,
  makeDailyPageCountry,
  makeDailyQuery,
  makeDailyQueryCountry,
  makeGscProperty,
  makeKeywordQuery,
  makePage,
  makeProject,
  makeUser,
} from "#server/test/factories";
import * as projectBrandRuleRepo from "#server/repositories/project-brand-rule.repo";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { getProjectChanges } from "#server/services/performance/changes";
import { getProjectCountries } from "#server/services/performance/countries";

const NOW = { startDate: "2026-07-15", endDate: "2026-07-28" };
const BEFORE = { startDate: "2026-07-01", endDate: "2026-07-14" };
const FILTERS = {
  ...NOW,
  country: "all",
  compare: "previous" as const,
};

const seed = async () => {
  const owner = await makeUser();
  const project = await makeProject({ userId: owner.id, name: "Changes" });
  const property = await makeGscProperty({
    projectId: project.id,
    userId: owner.id,
  });
  return { owner, project, property };
};

const query = (
  propertyId: number,
  text: string,
  date: string,
  clicks: number,
  impressions = clicks * 10,
  country?: string,
) =>
  country
    ? makeDailyQueryCountry({
        propertyId,
        date,
        query: text,
        country,
        clicks,
        impressions,
        position: 4,
      })
    : makeDailyQuery({
        propertyId,
        date,
        query: text,
        clicks,
        impressions,
        position: 4,
      });

describeIntegration("getProjectChanges (queries)", () => {
  const seedAbcd = async (country?: string) => {
    const ctx = await seed();
    const { property } = ctx;
    // A 100 -> 160, B 80 -> 20, C 0 -> 30, D 40 -> 0
    await query(property.id, "a", BEFORE.startDate, 100, 1000, country);
    await query(property.id, "a", NOW.startDate, 160, 1600, country);
    await query(property.id, "b", BEFORE.startDate, 80, 800, country);
    await query(property.id, "b", NOW.startDate, 20, 200, country);
    await query(property.id, "c", NOW.startDate, 30, 300, country);
    await query(property.id, "d", BEFORE.startDate, 40, 400, country);
    return ctx;
  };

  const summarize = (
    response: Awaited<ReturnType<typeof getProjectChanges>>,
  ) => ({
    gained: response.gained.map((row) => [row.key, row.difference, row.state]),
    lost: response.lost.map((row) => [row.key, row.difference, row.state]),
  });

  it("matches the manual calculation: A +60, C +30 new; B -60, D -40 dropped", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seedAbcd();
      const response = await getProjectChanges(
        owner.id,
        project.cuid,
        "query",
        FILTERS,
      );

      expect(summarize(response)).toEqual({
        gained: [
          ["a", 60, "existing"],
          ["c", 30, "new"],
        ],
        lost: [
          ["b", -60, "existing"],
          ["d", -40, "dropped"],
        ],
      });
      expect(response.window).toEqual(NOW);
      expect(response.comparisonWindow).toEqual(BEFORE);
      expect(response.windowShortened).toBe(false);
      expect(response.gained[0]).toMatchObject({
        clicksNow: 160,
        clicksBefore: 100,
        impressionsNow: 1600,
        impressionsBefore: 1000,
        positionNow: 4,
        positionBefore: 4,
      });
      expect(response.gained[1]).toMatchObject({
        clicksBefore: 0,
        positionBefore: null,
      });
    });
  });

  it("gives the same result from the country level for a country", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seedAbcd("deu");
      const response = await getProjectChanges(
        owner.id,
        project.cuid,
        "query",
        {
          ...FILTERS,
          country: "deu",
        },
      );
      expect(summarize(response)).toEqual({
        gained: [
          ["a", 60, "existing"],
          ["c", 30, "new"],
        ],
        lost: [
          ["b", -60, "existing"],
          ["d", -40, "dropped"],
        ],
      });

      const other = await getProjectChanges(owner.id, project.cuid, "query", {
        ...FILTERS,
        country: "usa",
      });
      expect(other.gained).toEqual([]);
      expect(other.lost).toEqual([]);
    });
  });

  it("returns at most five per side", async () => {
    await withCleanDb(async () => {
      const { owner, project, property } = await seed();
      for (let index = 0; index < 8; index += 1) {
        await query(property.id, `up ${index}`, NOW.startDate, 10 + index);
        await query(property.id, `down ${index}`, BEFORE.startDate, 10 + index);
      }
      const response = await getProjectChanges(
        owner.id,
        project.cuid,
        "query",
        FILTERS,
      );
      expect(response.gained.map((row) => row.key)).toEqual([
        "up 7",
        "up 6",
        "up 5",
        "up 4",
        "up 3",
      ]);
      expect(response.lost).toHaveLength(5);
    });
  });

  it("orders ties by the impressions difference, then by text", async () => {
    await withCleanDb(async () => {
      const { owner, project, property } = await seed();
      await query(property.id, "zeta", NOW.startDate, 10, 100);
      await query(property.id, "alpha", NOW.startDate, 10, 100);
      await query(property.id, "mid", NOW.startDate, 10, 500);
      const response = await getProjectChanges(
        owner.id,
        project.cuid,
        "query",
        FILTERS,
      );
      expect(response.gained.map((row) => row.key)).toEqual([
        "mid",
        "alpha",
        "zeta",
      ]);
    });
  });

  it("respects the brand filter and leaves pages alone", async () => {
    await withCleanDb(async () => {
      const { owner, project, property } = await seed();
      await projectBrandRuleRepo.replaceForProject(project.id, [
        {
          effect: "brand",
          mode: "contains",
          term: "changes",
          normalizedTerm: "changes",
        },
      ]);
      await query(property.id, "changes shop", NOW.startDate, 50);
      await query(property.id, "kuchen", NOW.startDate, 20);

      const branded = await getProjectChanges(owner.id, project.cuid, "query", {
        ...FILTERS,
        brand: "branded",
      });
      expect(branded.gained.map((row) => row.key)).toEqual(["changes shop"]);

      const non = await getProjectChanges(owner.id, project.cuid, "query", {
        ...FILTERS,
        brand: "non_branded",
      });
      expect(non.gained.map((row) => row.key)).toEqual(["kuchen"]);

      await makeDailyPage({
        propertyId: property.id,
        date: NOW.startDate,
        pageUrl: "https://changes.example/p",
        clicks: 9,
        impressions: 90,
      });
      const pages = await getProjectChanges(owner.id, project.cuid, "page", {
        ...FILTERS,
        brand: "branded",
      });
      expect(pages.gained.map((row) => row.key)).toEqual([
        "https://changes.example/p",
      ]);
    });
  });

  it("links a query to its keyword page by the normalised text", async () => {
    await withCleanDb(async () => {
      const { owner, project, property } = await seed();
      await query(property.id, "Mixed Case", NOW.startDate, 5);
      const keyword = await makeKeywordQuery({
        projectId: project.id,
        query: "Mixed Case",
        normalizedQuery: "mixed case",
      });
      const response = await getProjectChanges(
        owner.id,
        project.cuid,
        "query",
        FILTERS,
      );
      expect(response.gained[0]?.id).toBe(keyword.cuid);
    });
  });

  it("shortens a window over 90 days to the last 90 and says so", async () => {
    await withCleanDb(async () => {
      const { owner, project, property } = await seed();
      await query(property.id, "recent", "2026-07-20", 5);
      await query(property.id, "ancient", "2026-01-10", 500);
      const response = await getProjectChanges(
        owner.id,
        project.cuid,
        "query",
        {
          ...FILTERS,
          startDate: "2026-01-01",
          endDate: "2026-07-28",
        },
      );
      expect(response.windowShortened).toBe(true);
      expect(response.window).toEqual({
        startDate: "2026-04-30",
        endDate: "2026-07-28",
      });
      expect(response.gained.map((row) => row.key)).toEqual(["recent"]);
    });
  });

  it("uses the same dates a year earlier for compare=year", async () => {
    await withCleanDb(async () => {
      const { owner, project, property } = await seed();
      await query(property.id, "a", "2025-07-20", 10);
      await query(property.id, "a", "2026-07-20", 25);
      const response = await getProjectChanges(
        owner.id,
        project.cuid,
        "query",
        {
          ...FILTERS,
          compare: "year",
        },
      );
      expect(response.comparisonWindow).toEqual({
        startDate: "2025-07-15",
        endDate: "2025-07-28",
      });
      expect(response.gained[0]).toMatchObject({
        key: "a",
        difference: 15,
        state: "existing",
      });
    });
  });

  it("answers 404 for a project of someone else and empty without a property", async () => {
    await withCleanDb(async () => {
      const { project } = await seed();
      const stranger = await makeUser();
      await expect(
        getProjectChanges(stranger.id, project.cuid, "query", FILTERS),
      ).rejects.toMatchObject({ statusCode: 404 });

      const owner = await makeUser();
      const bare = await makeProject({ userId: owner.id });
      const result = await getProjectChanges(
        owner.id,
        bare.cuid,
        "query",
        FILTERS,
      );
      expect(result.gained).toEqual([]);
      expect(result.lost).toEqual([]);
    });
  });
});

describeIntegration("getProjectChanges (pages)", () => {
  it("ranks pages, marks new and dropped pages and links the page record", async () => {
    await withCleanDb(async () => {
      const { owner, project, property } = await seed();
      const page = await makePage({
        projectId: project.id,
        url: "https://changes.example/a",
      });
      const day = (url: string, date: string, clicks: number) =>
        makeDailyPage({
          propertyId: property.id,
          date,
          pageUrl: url,
          pageId: url.endsWith("/a") ? page.id : null,
          clicks,
          impressions: clicks * 10,
          position: 6,
        });
      await day("https://changes.example/a", BEFORE.startDate, 100);
      await day("https://changes.example/a", NOW.startDate, 160);
      await day("https://changes.example/b", BEFORE.startDate, 80);
      await day("https://changes.example/b", NOW.startDate, 20);
      await day("https://changes.example/c", NOW.startDate, 30);
      await day("https://changes.example/d", BEFORE.startDate, 40);

      const response = await getProjectChanges(
        owner.id,
        project.cuid,
        "page",
        FILTERS,
      );
      expect(
        response.gained.map((row) => [
          row.key.slice(-1),
          row.difference,
          row.state,
        ]),
      ).toEqual([
        ["a", 60, "existing"],
        ["c", 30, "new"],
      ]);
      expect(
        response.lost.map((row) => [
          row.key.slice(-1),
          row.difference,
          row.state,
        ]),
      ).toEqual([
        ["b", -60, "existing"],
        ["d", -40, "dropped"],
      ]);
      expect(response.gained[0]?.id).toBe(page.cuid);
      expect(response.gained[1]?.id).toBeNull();
    });
  });

  it("reads the country level for a country", async () => {
    await withCleanDb(async () => {
      const { owner, project, property } = await seed();
      await makeDailyPageCountry({
        propertyId: property.id,
        date: NOW.startDate,
        pageUrl: "https://changes.example/x",
        country: "deu",
        clicks: 12,
        impressions: 120,
      });
      await makeDailyPage({
        propertyId: property.id,
        date: NOW.startDate,
        pageUrl: "https://changes.example/y",
        clicks: 99,
        impressions: 990,
      });
      const response = await getProjectChanges(owner.id, project.cuid, "page", {
        ...FILTERS,
        country: "deu",
      });
      expect(response.gained.map((row) => row.key)).toEqual([
        "https://changes.example/x",
      ]);
    });
  });
});

describeIntegration("getProjectCountries", () => {
  it("lists only countries with data in the range, most clicks first, with names", async () => {
    await withCleanDb(async () => {
      const { owner, project, property } = await seed();
      const day = (country: string, date: string, clicks: number) =>
        makeDailyCountry({ propertyId: property.id, date, country, clicks });
      await day("usa", "2026-07-20", 30);
      await day("deu", "2026-07-20", 50);
      await day("deu", "2026-07-21", 50);
      await day("aut", "2026-07-20", 10);
      await day("fra", "2026-05-01", 999); // outside the range
      await makeDaily({ propertyId: property.id, date: "2026-07-20" });

      const response = await getProjectCountries(owner.id, project.cuid, NOW);

      expect(response.countries.map((row) => [row.code, row.clicks])).toEqual([
        ["deu", 100],
        ["usa", 30],
        ["aut", 10],
      ]);
      expect(response.countries[0]?.name).toEqual({
        de: "Deutschland",
        en: "Germany",
      });
    });
  });

  it("caps the list at 50", async () => {
    await withCleanDb(async () => {
      const { owner, project, property } = await seed();
      const codes = Array.from(
        { length: 60 },
        (_, index) => `c${String(index).padStart(2, "0")}`,
      );
      for (const [index, code] of codes.entries()) {
        await makeDailyCountry({
          propertyId: property.id,
          date: "2026-07-20",
          country: code,
          clicks: 100 - index,
        });
      }
      const response = await getProjectCountries(owner.id, project.cuid, NOW);
      expect(response.countries).toHaveLength(50);
      expect(response.countries[0]?.code).toBe("c00");
      expect(response.countries[0]?.name.en).toBe("C00");
    });
  });

  it("is empty without a property and 404 for a stranger", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const bare = await makeProject({ userId: owner.id });
      expect(
        (await getProjectCountries(owner.id, bare.cuid, NOW)).countries,
      ).toEqual([]);
      const stranger = await makeUser();
      await expect(
        getProjectCountries(stranger.id, bare.cuid, NOW),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });
});
