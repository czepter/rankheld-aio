// Brand rules, the brand filter on the stored levels, the rollup and the
// brand/non-brand chart against a real Postgres. TEST_DATABASE_URL only.
//
// Nothing here may reach Google: the rule service and the rollup read stored
// tables. The GSC client is replaced by a recorder and `fetch` is spied on, and
// one test asserts both stay untouched across rule changes, the rollup and the
// chart read.

import { beforeEach, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";

import { db } from "#server/db";
import {
  gscBrandDaily,
  gscBrandRollupState,
  gscDailyQuery,
} from "#server/db/schema.postgres";
import * as projectBrandRuleRepo from "#server/repositories/project-brand-rule.repo";
import {
  makeDaily,
  makeDailyCountry,
  makeDailyQuery,
  makeDailyQueryCountry,
  makeGscProperty,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const enqueue = vi.hoisted(() => vi.fn(async () => undefined));
const gscClientCalls = vi.hoisted(() => vi.fn());
vi.mock("#server/workers/lib/gsc-client", () => ({
  GscClient: vi.fn(function () {
    gscClientCalls("construct");
    return { query: (...args: unknown[]) => gscClientCalls("query", ...args) };
  }),
}));
vi.mock("#server/services/gsc/brand-rollup-enqueue", () => ({
  enqueueBrandRollup: enqueue,
}));

const {
  getBrandRules,
  getBrandSplit,
  previewBrandRules,
  putBrandRules,
  resolveBrandScope,
} = await import("#server/services/gsc/brand");
const { runBrandRollup } = await import("#server/services/gsc/brand-rollup");
const { getProjectQueries } =
  await import("#server/services/performance/queries-list");
const { getProjectQueryInsights } =
  await import("#server/services/performance/query-insights");

const RANGE = {
  startDate: "2026-07-01",
  endDate: "2026-07-28",
  country: "all",
  compare: "previous" as const,
};

const seed = async (name: string) => {
  const owner = await makeUser();
  const project = await makeProject({
    userId: owner.id,
    name,
    rootUrl: `https://www.${name.toLowerCase()}.example`,
  });
  const property = await makeGscProperty({
    projectId: project.id,
    userId: owner.id,
  });
  return { owner, project, property };
};

/** A project whose brand is its name, as an explicit `brand` rule (RANKH-44 supplies no terms yet). */
const seedBranded = async (name: string) => {
  const ctx = await seed(name);
  const term = name.toLowerCase();
  await projectBrandRuleRepo.replaceForProject(ctx.project.id, [
    { effect: "brand", mode: "contains", term, normalizedTerm: term },
  ]);
  return ctx;
};

const q = (
  propertyId: number,
  query: string,
  clicks: number,
  date = "2026-07-10",
  position = 5,
) =>
  makeDailyQuery({
    propertyId,
    date,
    query,
    clicks,
    impressions: clicks * 10 + 10,
    position,
  });

beforeEach(() => enqueue.mockClear());

describeIntegration("brand rules", () => {
  it("round-trips the list, normalises it and drops duplicates", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed("Apple");

      const saved = await putBrandRules(owner.id, project.cuid, [
        { effect: "brand", mode: "contains", term: "  Acme  Shop " },
        { effect: "brand", mode: "contains", term: "acme shop" },
        { effect: "not_brand", mode: "exact", term: "apple pie" },
      ]);

      expect(saved.rules).toEqual([
        { effect: "brand", mode: "contains", term: "Acme  Shop" },
        { effect: "not_brand", mode: "exact", term: "apple pie" },
      ]);
      expect(saved.hasBrandTerms).toBe(true);
      expect(await getBrandRules(owner.id, project.cuid)).toEqual(saved);
    });
  });

  it("replaces the whole list on every save", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed("Apple");
      await putBrandRules(owner.id, project.cuid, [
        { effect: "brand", mode: "exact", term: "one" },
      ]);
      const second = await putBrandRules(owner.id, project.cuid, [
        { effect: "brand", mode: "exact", term: "two" },
      ]);
      expect(second.rules.map((rule) => rule.term)).toEqual(["two"]);
    });
  });

  it("rejects the 51st rule and names the limit", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed("Apple");
      const rules = Array.from({ length: 51 }, (_, index) => ({
        effect: "brand" as const,
        mode: "exact" as const,
        term: `term ${index}`,
      }));
      await expect(
        putBrandRules(owner.id, project.cuid, rules),
      ).rejects.toMatchObject({
        statusCode: 400,
        message: expect.stringContaining("50"),
      });
    });
  });

  it("rejects a term over 120 characters and an empty term", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed("Apple");
      await expect(
        putBrandRules(owner.id, project.cuid, [
          { effect: "brand", mode: "exact", term: "x".repeat(121) },
        ]),
      ).rejects.toMatchObject({ statusCode: 400 });
      await expect(
        putBrandRules(owner.id, project.cuid, [
          { effect: "brand", mode: "exact", term: "   " },
        ]),
      ).rejects.toMatchObject({ statusCode: 400 });
    });
  });

  it("answers 404 for a project of someone else", async () => {
    await withCleanDb(async () => {
      const { project } = await seed("Apple");
      const stranger = await makeUser();
      await expect(
        getBrandRules(stranger.id, project.cuid),
      ).rejects.toMatchObject({
        statusCode: 404,
      });
      await expect(
        putBrandRules(stranger.id, project.cuid, []),
      ).rejects.toMatchObject({ statusCode: 404 });
      await expect(
        previewBrandRules(stranger.id, project.cuid, []),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  it("asks for a full rebuild of the rollup when the rules change", async () => {
    await withCleanDb(async () => {
      const { owner, project, property } = await seed("Apple");
      await putBrandRules(owner.id, project.cuid, [
        { effect: "brand", mode: "exact", term: "x1" },
      ]);
      expect(enqueue).toHaveBeenCalledTimes(1);
      expect(enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: project.id,
          projectGscPropertyId: property.id,
          full: true,
        }),
      );
    });
  });
});

describeIntegration("brand filter on stored queries", () => {
  it("lists a query stored 12 months ago under brand after a variant is added, without a resync", async () => {
    await withCleanDb(async () => {
      const { owner, project, property } = await seed("Widgetworks");
      await q(property.id, "acme login", 12, "2025-07-15");
      await q(property.id, "weather today", 30, "2025-07-15");
      const wide = {
        ...RANGE,
        startDate: "2025-07-01",
        endDate: "2025-07-31",
      };

      const before = await getProjectQueries(owner.id, project.cuid, {
        ...wide,
        brand: "branded",
      });
      expect(before.queries.map((row) => row.query)).toEqual([]);

      await putBrandRules(owner.id, project.cuid, [
        { effect: "brand", mode: "contains", term: "acme" },
      ]);

      const branded = await getProjectQueries(owner.id, project.cuid, {
        ...wide,
        brand: "branded",
      });
      const nonBranded = await getProjectQueries(owner.id, project.cuid, {
        ...wide,
        brand: "non_branded",
      });
      expect(branded.queries.map((row) => row.query)).toEqual(["acme login"]);
      expect(nonBranded.queries.map((row) => row.query)).toEqual([
        "weather today",
      ]);
    });
  });

  it("brand Apple with a not_brand rule 'apple pie': 'apple store' is brand, 'apple pie rezept' is not", async () => {
    await withCleanDb(async () => {
      const { owner, project, property } = await seedBranded("Apple");
      await q(property.id, "apple store", 10);
      await q(property.id, "apple pie rezept", 20);
      await q(property.id, "kuchen", 5);
      await putBrandRules(owner.id, project.cuid, [
        { effect: "brand", mode: "contains", term: "apple" },
        { effect: "not_brand", mode: "contains", term: "apple pie" },
      ]);

      const branded = await getProjectQueries(owner.id, project.cuid, {
        ...RANGE,
        brand: "branded",
      });
      const nonBranded = await getProjectQueries(owner.id, project.cuid, {
        ...RANGE,
        brand: "non_branded",
      });
      expect(branded.queries.map((row) => row.query)).toEqual(["apple store"]);
      expect(nonBranded.queries.map((row) => row.query)).toEqual([
        "apple pie rezept",
        "kuchen",
      ]);
    });
  });

  it("takes the cap of 500 after the filter", async () => {
    await withCleanDb(async () => {
      const { owner, project, property } = await seedBranded("Apple");
      // 600 brand queries with more clicks than 3 non-brand ones: the
      // non-brand list must still contain all 3.
      for (let index = 0; index < 600; index += 1) {
        await q(property.id, `apple item ${index}`, 100 + index);
      }
      for (const name of ["kuchen", "brot", "wein"]) {
        await q(property.id, name, 1);
      }

      const nonBranded = await getProjectQueries(owner.id, project.cuid, {
        ...RANGE,
        brand: "non_branded",
      });
      expect(nonBranded.queries.map((row) => row.query).sort()).toEqual([
        "brot",
        "kuchen",
        "wein",
      ]);
      const branded = await getProjectQueries(owner.id, project.cuid, {
        ...RANGE,
        brand: "branded",
      });
      expect(branded.queries).toHaveLength(500);
    });
  });

  it("leaves the unfiltered list as it was", async () => {
    await withCleanDb(async () => {
      const { owner, project, property } = await seedBranded("Apple");
      await q(property.id, "apple store", 10);
      await q(property.id, "kuchen", 5);

      const all = await getProjectQueries(owner.id, project.cuid, RANGE);
      const explicitAll = await getProjectQueries(owner.id, project.cuid, {
        ...RANGE,
        brand: "all",
      });
      expect(all.queries.map((row) => row.query)).toEqual([
        "apple store",
        "kuchen",
      ]);
      expect(explicitAll).toEqual(all);
    });
  });

  it("filters by country and brand together", async () => {
    await withCleanDb(async () => {
      const { owner, project, property } = await seedBranded("Apple");
      await makeDailyQueryCountry({
        propertyId: property.id,
        date: "2026-07-10",
        query: "apple store",
        country: "deu",
        clicks: 5,
        impressions: 50,
        position: 3,
      });
      await makeDailyQueryCountry({
        propertyId: property.id,
        date: "2026-07-10",
        query: "kuchen",
        country: "deu",
        clicks: 2,
        impressions: 20,
        position: 3,
      });
      await makeDailyQueryCountry({
        propertyId: property.id,
        date: "2026-07-10",
        query: "apple store",
        country: "usa",
        clicks: 9,
        impressions: 90,
        position: 3,
      });

      const result = await getProjectQueries(owner.id, project.cuid, {
        ...RANGE,
        country: "deu",
        brand: "branded",
      });
      expect(result.queries.map((row) => [row.query, row.clicks])).toEqual([
        ["apple store", 5],
      ]);
    });
  });

  it("applies the filter to the position distribution and the low-CTR list", async () => {
    await withCleanDb(async () => {
      const { owner, project, property } = await seedBranded("Apple");
      await q(property.id, "apple store", 10, "2026-07-10", 2);
      await q(property.id, "kuchen", 5, "2026-07-10", 15);

      const insights = await getProjectQueryInsights(owner.id, project.cuid, {
        ...RANGE,
        brand: "branded",
      });
      expect(insights.totalQueries).toBe(1);
      expect(
        insights.positionBuckets.find((bucket) => bucket.bucket === "top3")
          ?.queries,
      ).toBe(1);

      const non = await getProjectQueryInsights(owner.id, project.cuid, {
        ...RANGE,
        brand: "non_branded",
      });
      expect(non.totalQueries).toBe(1);
      expect(
        non.positionBuckets.find((bucket) => bucket.bucket === "top11to20")
          ?.queries,
      ).toBe(1);
    });
  });

  it("returns the whole list for non_branded and nothing for branded when no term exists", async () => {
    await withCleanDb(async () => {
      const { owner, project, property } = await seed("ab");
      await q(property.id, "kuchen", 5);
      const none = await resolveBrandScope(project.id, "branded");
      expect(none?.spec.terms).toEqual([]);

      const branded = await getProjectQueries(owner.id, project.cuid, {
        ...RANGE,
        brand: "branded",
      });
      const non = await getProjectQueries(owner.id, project.cuid, {
        ...RANGE,
        brand: "non_branded",
      });
      expect(branded.queries).toEqual([]);
      expect(non.queries.map((row) => row.query)).toEqual(["kuchen"]);
    });
  });
});

describeIntegration("brand rule preview", () => {
  it("lists the matched queries by clicks, counts them and gives the share", async () => {
    await withCleanDb(async () => {
      const { owner, project, property } = await seed("Widgetworks");
      const today = new Date("2026-07-28T12:00:00Z");
      await q(property.id, "acme login", 30, "2026-07-20");
      await q(property.id, "acme shop", 10, "2026-07-21");
      await q(property.id, "other thing", 60, "2026-07-22");
      // Outside the 28 days.
      await q(property.id, "acme old", 99, "2026-06-01");

      const preview = await previewBrandRules(
        owner.id,
        project.cuid,
        [{ effect: "brand", mode: "contains", term: "acme" }],
        today,
      );

      expect(preview.queries.map((row) => row.query)).toEqual([
        "acme login",
        "acme shop",
      ]);
      expect(preview.matchedQueries).toBe(2);
      expect(preview.matchedShare).toBeCloseTo(40 / 100, 5);
      expect(preview.window).toEqual({
        startDate: "2026-07-01",
        endDate: "2026-07-28",
      });
    });
  });

  it("counts the queries each rule matches, in the order of the request", async () => {
    await withCleanDb(async () => {
      const { owner, project, property } = await seed("Widgetworks");
      const today = new Date("2026-07-28T12:00:00Z");
      await q(property.id, "acme login", 30, "2026-07-20");
      await q(property.id, "acme login", 1, "2026-07-21");
      await q(property.id, "acme shop", 10, "2026-07-21");
      await q(property.id, "other thing", 60, "2026-07-22");
      await q(property.id, "acme old", 99, "2026-06-01");

      const preview = await previewBrandRules(
        owner.id,
        project.cuid,
        [
          { effect: "brand", mode: "contains", term: "Acme" },
          { effect: "not_brand", mode: "exact", term: "acme shop" },
          { effect: "brand", mode: "starts_with", term: "nothing" },
          // A second spelling of the first rule gets the same count.
          { effect: "brand", mode: "contains", term: " acme " },
        ],
        today,
      );

      expect(preview.ruleMatches).toEqual([2, 1, 0, 2]);
      expect(preview.matchedQueries).toBe(1);
    });
  });

  it("stores nothing", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed("Widgetworks");
      await previewBrandRules(owner.id, project.cuid, [
        { effect: "brand", mode: "contains", term: "acme" },
      ]);
      const rules = await getBrandRules(owner.id, project.cuid);
      expect(rules.rules).toEqual([]);
      expect(enqueue).not.toHaveBeenCalled();
    });
  });

  it("returns an empty preview without a Search Console property", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id, name: "Solo" });
      const preview = await previewBrandRules(owner.id, project.cuid, []);
      expect(preview).toMatchObject({ queries: [], matchedQueries: 0 });
      expect(preview.matchedShare).toBeNull();
    });
  });
});

describeIntegration("brand rollup and split chart", () => {
  const seedSplit = async () => {
    const ctx = await seedBranded("Apple");
    // gsc_daily 100 clicks; query level 80: 50 brand, 30 non-brand (20 hidden).
    await makeDaily({
      propertyId: ctx.property.id,
      date: "2026-07-10",
      clicks: 100,
      impressions: 1000,
    });
    await q(ctx.property.id, "apple store", 50, "2026-07-10", 2);
    await q(ctx.property.id, "kuchen", 30, "2026-07-10", 8);
    return ctx;
  };

  it("shows 50, 30 and the total 100, and no 20", async () => {
    await withCleanDb(async () => {
      const { owner, project, property } = await seedSplit();
      await runBrandRollup({
        projectId: project.id,
        projectGscPropertyId: property.id,
      });

      const split = await getBrandSplit(owner.id, project.cuid, RANGE);

      expect(split.status).toBe("ready");
      expect(split.hiddenQueriesNote).toBe(true);
      expect(split.totals).toEqual({
        brandClicks: 50,
        nonBrandClicks: 30,
        propertyClicks: 100,
      });
      expect(JSON.stringify(split.totals)).not.toContain("20");
      expect(split.series).toEqual([
        {
          date: "2026-07-10",
          brand: { clicks: 50, impressions: 510, position: 2 },
          nonBrand: { clicks: 30, impressions: 310, position: 8 },
        },
      ]);
    });
  });

  it("says 'rebuilding' and carries the unsplit series until the rollup exists", async () => {
    await withCleanDb(async () => {
      const { owner, project, property } = await seedSplit();

      const split = await getBrandSplit(owner.id, project.cuid, RANGE);
      expect(split.status).toBe("rebuilding");
      expect(split.series).toEqual([]);
      expect(split.unsplit).toEqual([
        { date: "2026-07-10", clicks: 100, impressions: 1000 },
      ]);
      expect(split.hiddenQueriesNote).toBe(false);
      expect(enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          projectGscPropertyId: property.id,
          full: true,
        }),
      );
    });
  });

  it("reports 'no_terms' without a brand term and does not build anything", async () => {
    await withCleanDb(async () => {
      const { owner, project, property } = await seed("ab");
      await makeDaily({
        propertyId: property.id,
        date: "2026-07-10",
        clicks: 7,
      });
      await q(property.id, "kuchen", 5);

      expect(
        await runBrandRollup({
          projectId: project.id,
          projectGscPropertyId: property.id,
        }),
      ).toEqual({ status: "skipped", reason: "no-terms" });
      const split = await getBrandSplit(owner.id, project.cuid, RANGE);
      expect(split.status).toBe("no_terms");
      expect(split.totals.propertyClicks).toBe(7);
    });
  });

  it("removes rows and state when the last brand term disappears, so re-adding it rebuilds", async () => {
    await withCleanDb(async () => {
      const { owner, project, property } = await seedBranded("Apple");
      await q(property.id, "apple store", 40, "2026-07-10");
      const args = {
        projectId: project.id,
        projectGscPropertyId: property.id,
      };
      await runBrandRollup(args);
      expect(await db.select().from(gscBrandDaily)).not.toEqual([]);

      await putBrandRules(owner.id, project.cuid, []);
      expect(await runBrandRollup(args)).toEqual({
        status: "skipped",
        reason: "no-terms",
      });
      expect(await db.select().from(gscBrandDaily)).toEqual([]);
      expect(await db.select().from(gscBrandRollupState)).toEqual([]);

      await putBrandRules(owner.id, project.cuid, [
        { effect: "brand", mode: "contains", term: "Apple" },
      ]);
      expect((await getBrandSplit(owner.id, project.cuid, RANGE)).status).toBe(
        "rebuilding",
      );
    });
  });

  it("builds per country from the country level and never adds countries up for 'all'", async () => {
    await withCleanDb(async () => {
      const { owner, project, property } = await seedBranded("Apple");
      await q(property.id, "apple store", 40, "2026-07-10");
      await makeDailyQueryCountry({
        propertyId: property.id,
        date: "2026-07-10",
        query: "apple store",
        country: "deu",
        clicks: 25,
        impressions: 100,
        position: 3,
      });
      await makeDailyCountry({
        propertyId: property.id,
        date: "2026-07-10",
        country: "deu",
        clicks: 25,
        impressions: 100,
      });
      await runBrandRollup({
        projectId: project.id,
        projectGscPropertyId: property.id,
      });

      const all = await getBrandSplit(owner.id, project.cuid, RANGE);
      const deu = await getBrandSplit(owner.id, project.cuid, {
        ...RANGE,
        country: "deu",
      });
      expect(all.totals.brandClicks).toBe(40);
      expect(deu.totals.brandClicks).toBe(25);
      expect(deu.totals.propertyClicks).toBe(25);
    });
  });

  it("a sync adds only the synced dates", async () => {
    await withCleanDb(async () => {
      const { owner, project, property } = await seedBranded("Apple");
      await q(property.id, "apple store", 10, "2026-07-01");
      await q(property.id, "apple store", 10, "2026-07-02");
      await runBrandRollup({
        projectId: project.id,
        projectGscPropertyId: property.id,
      });

      // The stored 07-01 row changes behind the rollup's back, and 07-03
      // arrives; the sync names only 07-03.
      await db
        .update(gscDailyQuery)
        .set({ clicks: 99 })
        .where(
          and(
            eq(gscDailyQuery.projectGscPropertyId, property.id),
            eq(gscDailyQuery.date, "2026-07-01"),
          ),
        );
      await q(property.id, "apple store", 7, "2026-07-03");

      const result = await runBrandRollup({
        projectId: project.id,
        projectGscPropertyId: property.id,
        startDate: "2026-07-03",
        endDate: "2026-07-03",
      });
      expect(result).toEqual({
        status: "incremental",
        startDate: "2026-07-03",
        endDate: "2026-07-03",
      });

      const split = await getBrandSplit(owner.id, project.cuid, RANGE);
      expect(
        split.series.map((point) => [point.date, point.brand.clicks]),
      ).toEqual([
        ["2026-07-01", 10],
        ["2026-07-02", 10],
        ["2026-07-03", 7],
      ]);
    });
  });

  it("a rule change rebuilds the whole history once, and a second job finds nothing to do", async () => {
    await withCleanDb(async () => {
      const { owner, project, property } = await seedBranded("Apple");
      await q(property.id, "acme login", 10, "2026-05-02");
      await q(property.id, "apple store", 4, "2026-07-02");
      await runBrandRollup({
        projectId: project.id,
        projectGscPropertyId: property.id,
      });
      expect(
        (
          await getBrandSplit(owner.id, project.cuid, {
            ...RANGE,
            startDate: "2026-05-01",
          })
        ).totals,
      ).toMatchObject({ brandClicks: 4, nonBrandClicks: 10 });

      await putBrandRules(owner.id, project.cuid, [
        { effect: "brand", mode: "contains", term: "apple" },
        { effect: "brand", mode: "contains", term: "acme" },
      ]);

      // Until the rebuild ran, rows of the old rules are not shown.
      const during = await getBrandSplit(owner.id, project.cuid, {
        ...RANGE,
        startDate: "2026-05-01",
      });
      expect(during.status).toBe("rebuilding");
      expect(during.series).toEqual([]);

      const first = await runBrandRollup({
        projectId: project.id,
        projectGscPropertyId: property.id,
      });
      expect(first).toEqual({ status: "full", months: 3, passes: 1 });
      const second = await runBrandRollup({
        projectId: project.id,
        projectGscPropertyId: property.id,
      });
      expect(second).toEqual({ status: "up-to-date" });

      const after = await getBrandSplit(owner.id, project.cuid, {
        ...RANGE,
        startDate: "2026-05-01",
      });
      expect(after.status).toBe("ready");
      expect(after.totals).toMatchObject({
        brandClicks: 14,
        nonBrandClicks: 0,
      });

      // No row of the old rules is left behind.
      const rows = await db
        .select({ hash: gscBrandDaily.rulesHash })
        .from(gscBrandDaily)
        .where(eq(gscBrandDaily.projectGscPropertyId, property.id));
      expect(new Set(rows.map((row) => row.hash)).size).toBe(1);
    });
  });

  it("rebuilds an interrupted build in full", async () => {
    await withCleanDb(async () => {
      const { project, property } = await seedBranded("Apple");
      await q(property.id, "apple store", 10, "2026-07-01");
      const { saveRollupState } =
        await import("#server/repositories/gsc-brand-daily.repo");
      const { loadBrandSpec } = await import("#server/services/gsc/brand");
      const { rulesHash } = await loadBrandSpec(project.id);
      await saveRollupState(property.id, { rulesHash, status: "building" });

      const result = await runBrandRollup({
        projectId: project.id,
        projectGscPropertyId: property.id,
        startDate: "2026-07-01",
        endDate: "2026-07-01",
      });
      expect(result).toMatchObject({ status: "full" });
    });
  });

  it("resumes a build after the last finished month and leaves finished months alone", async () => {
    await withCleanDb(async () => {
      const { project, property } = await seedBranded("Apple");
      await q(property.id, "apple store", 10, "2026-05-02");
      await q(property.id, "apple store", 20, "2026-06-02");
      await q(property.id, "apple store", 30, "2026-07-02");
      const args = { projectId: project.id, projectGscPropertyId: property.id };
      expect(await runBrandRollup(args)).toEqual({
        status: "full",
        months: 3,
        passes: 1,
      });

      // An interruption after June: July is gone, the state says "building".
      const { saveRollupState } =
        await import("#server/repositories/gsc-brand-daily.repo");
      const { loadBrandSpec } = await import("#server/services/gsc/brand");
      const { rulesHash } = await loadBrandSpec(project.id);
      await db
        .delete(gscBrandDaily)
        .where(
          and(
            eq(gscBrandDaily.projectGscPropertyId, property.id),
            eq(gscBrandDaily.date, "2026-07-02"),
          ),
        );
      // Marker: a rebuilt May would overwrite it.
      await db
        .update(gscBrandDaily)
        .set({ clicks: 999 })
        .where(
          and(
            eq(gscBrandDaily.projectGscPropertyId, property.id),
            eq(gscBrandDaily.date, "2026-05-02"),
          ),
        );
      await saveRollupState(property.id, {
        rulesHash,
        status: "building",
        builtThrough: "2026-06-30",
      });

      expect(await runBrandRollup(args)).toEqual({
        status: "full",
        months: 1,
        passes: 1,
      });
      const rows = await db
        .select({ date: gscBrandDaily.date, clicks: gscBrandDaily.clicks })
        .from(gscBrandDaily)
        .where(eq(gscBrandDaily.projectGscPropertyId, property.id));
      expect(
        Object.fromEntries(rows.map((row) => [row.date, row.clicks])),
      ).toEqual({ "2026-05-02": 999, "2026-06-02": 20, "2026-07-02": 30 });
    });
  });

  it("a build that fails in month two keeps month one and finishes the rest on retry", async () => {
    await withCleanDb(async () => {
      const { project, property } = await seedBranded("Apple");
      await q(property.id, "apple store", 10, "2026-05-02");
      await q(property.id, "apple store", 20, "2026-06-02");
      await q(property.id, "apple store", 30, "2026-07-02");
      const args = { projectId: project.id, projectGscPropertyId: property.id };
      const repo = await import("#server/repositories/gsc-brand-daily.repo");

      const original = repo.rebuildRange;
      let calls = 0;
      const spy = vi
        .spyOn(repo, "rebuildRange")
        .mockImplementation(async (...params) => {
          calls += 1;
          if (calls === 2) throw new Error("connection lost");
          return original(...params);
        });
      await expect(runBrandRollup(args)).rejects.toThrow("connection lost");
      spy.mockRestore();

      expect(await repo.findRollupState(property.id)).toMatchObject({
        status: "building",
        builtThrough: "2026-05-31",
      });
      expect(await runBrandRollup(args)).toEqual({
        status: "full",
        months: 2,
        passes: 1,
      });
      expect(await repo.findRollupState(property.id)).toMatchObject({
        status: "ready",
        builtThrough: null,
      });
    });
  });

  it("a rule change during a rebuild is picked up by another pass", async () => {
    await withCleanDb(async () => {
      const { owner, project, property } = await seedBranded("Apple");
      await q(property.id, "apple store", 10, "2026-07-02");
      await q(property.id, "acme login", 5, "2026-07-03");
      const args = { projectId: project.id, projectGscPropertyId: property.id };
      const repo = await import("#server/repositories/gsc-brand-daily.repo");

      const original = repo.rebuildRange;
      let edited = false;
      const spy = vi
        .spyOn(repo, "rebuildRange")
        .mockImplementation(async (...params) => {
          await original(...params);
          if (!edited) {
            edited = true;
            // The queue drops the request this edit sends while the job runs.
            await projectBrandRuleRepo.replaceForProject(project.id, [
              {
                effect: "brand",
                mode: "contains",
                term: "acme",
                normalizedTerm: "acme",
              },
            ]);
          }
        });
      const result = await runBrandRollup(args);
      spy.mockRestore();

      expect(result).toEqual({ status: "full", months: 2, passes: 2 });
      const split = await getBrandSplit(owner.id, project.cuid, RANGE);
      expect(split.status).toBe("ready");
      expect(split.totals).toMatchObject({
        brandClicks: 5,
        nonBrandClicks: 10,
      });
    });
  });

  it("answers 'no_data' for a property without query rows instead of rebuilding forever", async () => {
    await withCleanDb(async () => {
      const { owner, project, property } = await seedBranded("Apple");
      await makeDaily({
        propertyId: property.id,
        date: "2026-07-10",
        clicks: 12,
      });
      const args = { projectId: project.id, projectGscPropertyId: property.id };

      expect(await runBrandRollup(args)).toEqual({
        status: "skipped",
        reason: "no-data",
      });
      const split = await getBrandSplit(owner.id, project.cuid, RANGE);
      expect(split.status).toBe("no_data");
      expect(split.totals.propertyClicks).toBe(12);
      expect(enqueue).not.toHaveBeenCalled();

      // The first sync with query data refreshes its own days.
      await q(property.id, "apple store", 4, "2026-07-10");
      await runBrandRollup({
        ...args,
        startDate: "2026-07-10",
        endDate: "2026-07-10",
      });
      const after = await getBrandSplit(owner.id, project.cuid, RANGE);
      expect(after.status).toBe("ready");
      expect(after.totals.brandClicks).toBe(4);
    });
  });

  it("builds from the country level alone when the query level has no rows yet", async () => {
    await withCleanDb(async () => {
      const { owner, project, property } = await seedBranded("Apple");
      await makeDailyQueryCountry({
        propertyId: property.id,
        date: "2026-07-10",
        query: "apple store",
        country: "deu",
        clicks: 6,
        impressions: 60,
        position: 3,
      });
      const result = await runBrandRollup({
        projectId: project.id,
        projectGscPropertyId: property.id,
      });
      expect(result).toMatchObject({ status: "full" });
      const deu = await getBrandSplit(owner.id, project.cuid, {
        ...RANGE,
        country: "deu",
      });
      expect(deu.totals.brandClicks).toBe(6);
    });
  });

  it("reports 'not_connected' for a project without a Search Console property", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id, name: "Solo" });
      const split = await getBrandSplit(owner.id, project.cuid, RANGE);
      expect(split.status).toBe("not_connected");
    });
  });

  it("never calls Google for rule changes, the rollup or the chart", async () => {
    await withCleanDb(async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      gscClientCalls.mockClear();
      const { owner, project, property } = await seedBranded("Apple");
      await q(property.id, "apple store", 10, "2026-07-02");

      await putBrandRules(owner.id, project.cuid, [
        { effect: "brand", mode: "contains", term: "apple" },
        { effect: "not_brand", mode: "contains", term: "store" },
      ]);
      await previewBrandRules(owner.id, project.cuid, []);
      await runBrandRollup({
        projectId: project.id,
        projectGscPropertyId: property.id,
      });
      await getBrandSplit(owner.id, project.cuid, RANGE);

      expect(gscClientCalls).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
      fetchSpy.mockRestore();
    });
  });

  it("skips a property that belongs to another project", async () => {
    await withCleanDb(async () => {
      const one = await seedBranded("Apple");
      const two = await seed("Pearly");
      expect(
        await runBrandRollup({
          projectId: one.project.id,
          projectGscPropertyId: two.property.id,
        }),
      ).toEqual({ status: "skipped", reason: "property-not-found" });
    });
  });
});
