import { filterRows } from "~~/shared/exports/keyword-gap";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { db } from "#server/db";
import {
  dataforseoLocations,
  providerCostEntries,
  projects,
  providerResponseCache,
  projectBrandRules,
  projectKeywordMetrics,
  researchSearches,
  savedKeywords,
  user,
} from "#server/db/schema.postgres";
import { getRedis } from "#server/infra/redis";
import {
  DataForSeoTransportError,
  setDataForSeoTransport,
} from "#server/infra/provider/dataforseo-http";
import { ageAnswers, storedFetchTimes } from "#server/test/age-answers";
import {
  makeDaily,
  makeDailyQuery,
  makeGscProperty,
  makeProject,
  makeSerpKeyword,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import {
  RANKED_KEYWORDS_PATH,
  fakeTransport,
  newFake,
  rankedItem,
  type FakeBehaviour,
  type FakeRanked,
} from "#server/test/competitor-fake-transport";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const { updateInstanceSettings } =
  await import("#server/services/settings/instance-settings");
const gap = await import("../keyword-gap");
const saved = await import("../saved-keywords");
const exporter = await import("../competitor-research-export");

const DE = 2276;
let fake: FakeBehaviour;

/** A list of `total` rows named `<prefix> i`, rank i+1. */
const generated = (prefix: string, total: number): FakeRanked => ({
  total,
  item: (i) => rankedItem(`${prefix} ${i}`, i + 1),
});

/** A list of fixed rows. */
const fixed = (rows: [string, number][]): FakeRanked => ({
  total: rows.length,
  item: (i) => rankedItem(rows[i]![0], rows[i]![1]),
});

const input = (over: Record<string, unknown> = {}) => ({
  competitors: ["rivale.de"],
  locationCode: DE,
  languageCode: "de",
  ...over,
});

const rankedCalls = (host?: string) =>
  fake.sent.filter(
    (c) => c.path === RANKED_KEYWORDS_PATH && (!host || c.body.target === host),
  );

async function setup(rootUrl = "https://www.example.com") {
  await db.insert(dataforseoLocations).values({
    locationCode: DE,
    locationName: "Germany",
    countryIsoCode: "DE",
    locationType: "Country",
    defaultLanguageCode: "de",
    labsLanguageCodes: ["de", "en"],
  });
  const owner = await makeUser();
  const project = await makeProject({ userId: owner.id, rootUrl });
  return { owner, project };
}

async function makeAdmin() {
  await db
    .insert(user)
    .values({
      id: "admin-1",
      name: "Admin",
      email: "admin@example.com",
      emailVerified: true,
      role: "admin",
    })
    .onConflictDoNothing();
}

async function ledgerTotal() {
  const entries = await db.select().from(providerCostEntries);
  return entries.reduce((sum, e) => sum + e.costUsd, 0);
}

const savedEnv = {
  login: process.env.DATAFORSEO_LOGIN,
  password: process.env.DATAFORSEO_PASSWORD,
};

beforeEach(async () => {
  fake = newFake();
  fake.ranked.set(
    "example.com",
    fixed([
      ["shared ok", 5],
      ["shared weak", 40],
      ["only mine", 3],
    ]),
  );
  fake.ranked.set(
    "rivale.de",
    fixed([
      ["shared ok", 3],
      ["shared weak", 2],
      ["wärmepumpe kosten", 1],
    ]),
  );
  fake.ranked.set("andere.de", fixed([["other topic", 1]]));
  process.env.DATAFORSEO_LOGIN = "test-login";
  process.env.DATAFORSEO_PASSWORD = "test-password";
  setDataForSeoTransport(fakeTransport(fake));
  const redis = getRedis();
  const keys = await redis.keys("provider:*");
  if (keys.length > 0) await redis.del(...keys);
});

afterEach(() => {
  setDataForSeoTransport(null);
  for (const [name, value] of [
    ["DATAFORSEO_LOGIN", savedEnv.login],
    ["DATAFORSEO_PASSWORD", savedEnv.password],
  ] as const) {
    if (value === undefined) Reflect.deleteProperty(process.env, name);
    else process.env[name] = value;
  }
});

describeIntegration("keyword gap", () => {
  it("saves rows of a comparison with the cached metrics, marks them and never pays", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const first = await gap.runKeywordGap(owner.id, project.cuid, input());
      const row = first.rows.find((r) => r.normalizedKeyword === "shared ok")!;
      expect(row.saved).toBe(false);
      const calls = fake.sent.length;
      const spent = await ledgerTotal();

      const result = await saved.saveKeywords(owner.id, project.cuid, {
        from: { kind: "competitor", searchCuid: first.searchCuid! },
        keywords: ["shared ok"],
      });

      expect(result).toEqual({ created: 1, updated: 0, withoutMetrics: 0 });
      expect(fake.sent).toHaveLength(calls);
      expect(await ledgerTotal()).toBe(spent);
      expect((await db.select().from(savedKeywords))[0]).toMatchObject({
        source: "competitor",
        locationCode: DE,
        languageCode: "de",
      });
      expect((await db.select().from(projectKeywordMetrics))[0]).toMatchObject({
        volume: row.volume,
        cpc: row.cpc,
        difficulty: row.difficulty,
      });
      const reopened = await gap.openKeywordGap(
        owner.id,
        project.cuid,
        first.searchCuid!,
      );
      expect(
        !reopened.expired &&
          reopened.result.rows.find((r) => r.normalizedKeyword === "shared ok")!
            .saved,
      ).toBe(true);

      await db.delete(providerResponseCache);
      const keys = await getRedis().keys("provider:*");
      if (keys.length > 0) await getRedis().del(...keys);
      expect(
        await saved.saveKeywords(owner.id, project.cuid, {
          from: { kind: "competitor", searchCuid: first.searchCuid! },
          keywords: ["only mine"],
        }),
      ).toEqual({ created: 1, updated: 0, withoutMetrics: 1 });
      expect(fake.sent).toHaveLength(calls);
    });
  });

  it("compares the lists: missing, weak, shared and own only, with one rank column per domain", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const result = await gap.runKeywordGap(owner.id, project.cuid, input());

      expect(rankedCalls()).toHaveLength(2);
      expect(rankedCalls("example.com")[0]!.body).toMatchObject({
        location_code: DE,
        language_code: "de",
        limit: 500,
        offset: 0,
      });
      const byKeyword = Object.fromEntries(
        result.rows.map((r) => [r.normalizedKeyword, r]),
      );
      expect(byKeyword["wärmepumpe kosten"]).toMatchObject({
        state: "missing",
        ownRank: null,
        bestCompetitorRank: 1,
      });
      expect(byKeyword["shared weak"]).toMatchObject({
        state: "shared",
        weak: true,
        ownRank: 40,
        bestCompetitorRank: 2,
      });
      expect(byKeyword["shared ok"]).toMatchObject({
        state: "shared",
        weak: false,
      });
      expect(byKeyword["only mine"]).toMatchObject({ state: "own_only" });
      expect(result.counts).toEqual({
        missing: 1,
        weak: 1,
        shared: 2,
        own_only: 1,
      });
      expect(result.domains.map((d) => [d.domain, d.role, d.status])).toEqual([
        ["example.com", "own", "complete"],
        ["rivale.de", "competitor", "complete"],
      ]);
      expect(result.complete).toBe(true);
      expect(result.missing).toEqual([]);
      expect(result.costUsd).toBeCloseTo(await ledgerTotal(), 8);
      expect(result.costUsd).toBeCloseTo(2 * 0.012 + 0.00012 * 6, 8);
    });
  });

  it("counts truncated lists: 1,000 loaded of 48,210, in two blocks of 500", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      fake.ranked.set("rivale.de", generated("big", 48_210));
      const result = await gap.runKeywordGap(owner.id, project.cuid, input());

      const rival = result.domains.find((d) => d.domain === "rivale.de")!;
      expect(rival).toMatchObject({
        status: "complete",
        loadedRows: 1000,
        totalRows: 48_210,
        truncated: true,
      });
      const own = result.domains.find((d) => d.role === "own")!;
      expect(own).toMatchObject({
        loadedRows: 3,
        totalRows: 3,
        truncated: false,
      });
      expect(
        rankedCalls("rivale.de").map((c) => [c.body.offset, c.body.limit]),
      ).toEqual([
        [0, 500],
        [500, 500],
      ]);
    });
  });

  it("pays only for the blocks it does not hold when a second comparison shares the own domain", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      await gap.runKeywordGap(owner.id, project.cuid, input());
      const second = await gap.runKeywordGap(
        owner.id,
        project.cuid,
        input({ competitors: ["andere.de"] }),
      );
      expect(rankedCalls("example.com")).toHaveLength(1);
      expect(rankedCalls("andere.de")).toHaveLength(1);
      expect(second.costUsd).toBeCloseTo(0.012 + 0.00012, 8);
      expect(await db.select().from(researchSearches)).toHaveLength(2);
    });
  });

  it("loads only the extra blocks when 3,000 rows follow 1,000", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      fake.ranked.set("rivale.de", generated("big", 48_210));
      await gap.runKeywordGap(owner.id, project.cuid, input());
      const before = rankedCalls("rivale.de").length;
      const result = await gap.runKeywordGap(
        owner.id,
        project.cuid,
        input({ rowsPerDomain: 3000 }),
      );
      expect(
        rankedCalls("rivale.de")
          .slice(before)
          .map((c) => c.body.offset),
      ).toEqual([1000, 1500, 2000, 2500]);
      expect(rankedCalls("example.com")).toHaveLength(1);
      expect(
        result.domains.find((d) => d.domain === "rivale.de")!.loadedRows,
      ).toBe(3000);
      // one history entry per comparison, however many rows it asked for
      expect(await db.select().from(researchSearches)).toHaveLength(1);
    });
  });

  describe("failure per domain", () => {
    it("keeps the paid blocks when a later block fails, reopens and exports them with what is missing", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        fake.ranked.set("rivale.de", generated("big", 48_210));
        fake.failWhen = (c) =>
          c.body.target === "rivale.de" && c.body.offset === 1000
            ? { statusCode: 50000, cost: 0.012 }
            : null;

        const result = await gap.runKeywordGap(
          owner.id,
          project.cuid,
          input({ rowsPerDomain: 3000 }),
        );
        const rival = result.domains.find((d) => d.domain === "rivale.de")!;
        expect(rival).toMatchObject({
          status: "partial",
          loadedRows: 1000,
          truncated: true,
        });
        expect(rival.missingBlocks).toBe(4);
        expect(rival.error).toEqual({
          code: expect.any(String),
          message: expect.any(String),
        });
        expect(result.complete).toBe(false);
        expect(result.missing).toEqual([
          { domain: "rivale.de", reason: "partial" },
        ]);
        // blocks behind the failed one were not sent
        expect(rankedCalls("rivale.de").map((c) => c.body.offset)).toEqual([
          0, 500, 1000,
        ]);
        // shown and stored cost include the billed failure and match the ledger
        expect(result.costUsd).toBeCloseTo(await ledgerTotal(), 8);
        const [stored] = await db.select().from(researchSearches);
        expect(stored!.costUsd).toBeCloseTo(await ledgerTotal(), 8);

        const sentBefore = fake.sent.length;
        process.env.DATAFORSEO_LOGIN = "";
        const opened = await gap.openKeywordGap(
          owner.id,
          project.cuid,
          result.searchCuid!,
        );
        expect(opened.expired).toBe(false);
        if (!opened.expired) {
          expect(opened.result.missing).toEqual([
            { domain: "rivale.de", reason: "partial" },
          ]);
          expect(opened.result.costUsd).toBe(0);
          expect(opened.estimate).not.toBeNull();
        }
        const file = await exporter.exportKeywordGap(owner.id, project.cuid, {
          searchCuid: result.searchCuid!,
          format: "csv",
          locale: "en",
        });
        expect(file.missing).toEqual(["rivale.de"]);
        expect(file.rows).toBeGreaterThan(0);
        expect(fake.sent).toHaveLength(sentBefore);
      });
    });

    it("sends no competitor call when the own first block failed, and records what was billed", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        fake.failWhen = (c) =>
          c.body.target === "example.com"
            ? { statusCode: 50000, cost: 0.012 }
            : null;
        const result = await gap.runKeywordGap(owner.id, project.cuid, input());
        expect(rankedCalls()).toHaveLength(1);
        expect(result.domains.map((d) => [d.domain, d.status])).toEqual([
          ["example.com", "failed"],
          ["rivale.de", "not_loaded"],
        ]);
        expect(result.rows.every((r) => r.state === null)).toBe(true);
        expect(result.costUsd).toBeCloseTo(0.012, 8);
        expect(result.costUsd).toBeCloseTo(await ledgerTotal(), 8);
      });
    });

    it("raises the first failure when nothing was loaded and nothing was billed", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        fake.failWhen = () => ({ statusCode: 50000, cost: 0 });
        await expect(
          gap.runKeywordGap(owner.id, project.cuid, input()),
        ).rejects.toBeDefined();
        expect(rankedCalls()).toHaveLength(1);
        expect(await db.select().from(researchSearches)).toHaveLength(0);
      });
    });
  });

  describe("checks before any paid call", () => {
    const refused = async (
      body: Record<string, unknown>,
      code: string,
      status = 400,
    ) => {
      const { owner, project } = await setup();
      await expect(
        gap.runKeywordGap(owner.id, project.cuid, input(body)),
      ).rejects.toMatchObject({ statusCode: status, data: { code } });
      expect(fake.sent).toHaveLength(0);
    };

    it("no competitor", async () => {
      await withCleanDb(() =>
        refused({ competitors: [] }, "invalid_competitor"),
      );
    });
    it("four competitors", async () => {
      await withCleanDb(() =>
        refused(
          { competitors: ["a.de", "b.de", "c.de", "d.de"] },
          "too_many_competitors",
        ),
      );
    });
    it("the own domain as competitor, also in another spelling", async () => {
      await withCleanDb(() =>
        refused(
          { competitors: ["WWW.Example.com"] },
          "own_domain_as_competitor",
        ),
      );
    });
    it("a competitor with a path", async () => {
      await withCleanDb(() =>
        refused({ competitors: ["rivale.de/blog"] }, "invalid_competitor"),
      );
    });
    it("a row count the story does not offer", async () => {
      await withCleanDb(() =>
        refused({ rowsPerDomain: 2000 }, "invalid_rows_per_domain"),
      );
    });
    it("an invalid view", async () => {
      await withCleanDb(() =>
        refused({ view: { tab: "everything" } }, "invalid_view"),
      );
    });
    it("more than 20 brand terms", async () => {
      await withCleanDb(() =>
        refused(
          {
            view: {
              filter: {
                brandTerms: Array.from({ length: 21 }, (_, i) => `b${i}`),
              },
            },
          },
          "too_many_brand_terms",
        ),
      );
    });
    it("a foreign project: 404", async () => {
      await withCleanDb(async () => {
        const { project } = await setup();
        const stranger = await makeUser();
        for (const run of [
          () => gap.runKeywordGap(stranger.id, project.cuid, input()),
          () => gap.estimateKeywordGap(stranger.id, project.cuid, input()),
          () => gap.openKeywordGap(stranger.id, project.cuid, "x"),
          () =>
            exporter.exportKeywordGap(stranger.id, project.cuid, {
              searchCuid: "x",
              format: "csv",
              locale: "en",
            }),
        ]) {
          await expect(run()).rejects.toMatchObject({ statusCode: 404 });
        }
        expect(fake.sent).toHaveLength(0);
      });
    });
  });

  describe("money", () => {
    it("names a held-back retry in the estimate after a timeout, and only then", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const keys = async () =>
          (
            await gap.estimateKeywordGap(owner.id, project.cuid, input())
          ).assumptions.map((a) => a.key);
        expect(await keys()).not.toContain("retryBlocked");
        setDataForSeoTransport(async () => {
          throw new DataForSeoTransportError("timeout", "slow", null);
        });
        await gap
          .runKeywordGap(owner.id, project.cuid, input())
          .catch(() => undefined);
        expect(await keys()).toContain("retryBlocked");
      });
    });

    it("estimates the whole run without a call, and 0 once it is cached", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const before = await gap.estimateKeywordGap(
          owner.id,
          project.cuid,
          input(),
        );
        expect(before).toMatchObject({ cached: false, amountsVisible: true });
        expect(before.units).toBeGreaterThan(0);
        expect(fake.sent).toHaveLength(0);
        await gap.runKeywordGap(owner.id, project.cuid, input());
        const after = await gap.estimateKeywordGap(
          owner.id,
          project.cuid,
          input(),
        );
        expect(after).toMatchObject({ cached: true, units: 0, maxUsd: 0 });
      });
    });

    it("checks the ceiling against the sum of all blocks before the first call", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const estimate = await gap.estimateKeywordGap(
          owner.id,
          project.cuid,
          input(),
        );
        // enough for one call, not for the run
        await expect(
          gap.runKeywordGap(owner.id, project.cuid, input(), {
            maxCostUsd: (estimate.maxUsd ?? 0) / 2,
          }),
        ).rejects.toMatchObject({
          statusCode: 422,
          data: { code: "cost_above_max" },
        });
        expect(fake.sent).toHaveLength(0);
        expect(await db.select().from(providerCostEntries)).toHaveLength(0);

        const ok = await gap.runKeywordGap(owner.id, project.cuid, input(), {
          maxCostUsd: estimate.maxUsd ?? 0,
        });
        expect(ok.complete).toBe(true);
      });
    });

    it("hides every amount while owners may not see amounts", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await makeAdmin();
        await updateInstanceSettings("admin-1", {
          "spend.ownersSeeAmounts": false,
        });
        const estimate = await gap.estimateKeywordGap(
          owner.id,
          project.cuid,
          input(),
        );
        expect(estimate).toMatchObject({
          expectedUsd: null,
          maxUsd: null,
          amountsVisible: false,
        });
        const error = (await gap
          .runKeywordGap(owner.id, project.cuid, input(), { maxCostUsd: 0.001 })
          .catch((e: unknown) => e)) as {
          statusCode: number;
          data: Record<string, unknown>;
        };
        expect(error.statusCode).toBe(422);
        expect(JSON.stringify(error.data)).not.toMatch(/\d+\.\d+/);
        const result = await gap.runKeywordGap(owner.id, project.cuid, input());
        expect(result.costUsd).toBeNull();
        expect(result.amountsVisible).toBe(false);
      });
    });

    it("pays once for identical starts at the same time", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await Promise.all([
          gap.runKeywordGap(owner.id, project.cuid, input()),
          gap.runKeywordGap(owner.id, project.cuid, input()),
        ]);
        expect(rankedCalls("example.com")).toHaveLength(1);
        expect(rankedCalls("rivale.de")).toHaveLength(1);
        expect(await db.select().from(researchSearches)).toHaveLength(1);
      });
    });
  });

  describe("Search Console and markers", () => {
    it("takes the own rank from Search Console for a competitor keyword the provider does not show", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const property = await makeGscProperty({
          projectId: project.id,
          userId: owner.id,
        });
        await makeDaily({
          propertyId: property.id,
          date: "2026-07-10",
          impressions: 50,
        });
        await makeDailyQuery({
          propertyId: property.id,
          date: "2026-07-10",
          query: "wärmepumpe kosten",
          impressions: 12,
          clicks: 1,
          position: 9,
        });
        // outside the 90-day window
        await makeDailyQuery({
          propertyId: property.id,
          date: "2026-03-01",
          query: "shared weak",
          impressions: 500,
          position: 2,
        });
        const result = await gap.runKeywordGap(owner.id, project.cuid, input());
        const row = result.rows.find(
          (r) => r.normalizedKeyword === "wärmepumpe kosten",
        )!;
        expect(row).toMatchObject({
          state: "shared",
          ownSource: "gsc",
          ownRank: null,
          gsc: { impressions: 12, clicks: 1 },
        });
        expect(result.gscConnected).toBe(true);
        expect(result.gscWindow).toEqual({
          from: "2026-04-12",
          to: "2026-07-10",
        });
        expect(
          result.rows.find((r) => r.normalizedKeyword === "shared weak")!.gsc,
        ).toBeNull();
      });
    });

    it("says Search Console is not connected, instead of treating missing as zero", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const result = await gap.runKeywordGap(owner.id, project.cuid, input());
        expect(result.gscConnected).toBe(false);
        expect(result.gscWindow).toBeNull();
      });
    });

    it("marks keywords the project tracks in the market", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const serp = await makeSerpKeyword({
          keyword: "Shared OK",
          normalizedKeyword: "shared ok",
          locationCode: DE,
          languageCode: "de",
        });
        await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: serp.id,
          keyword: "Shared OK",
          normalizedKeyword: "shared ok",
        });
        const result = await gap.runKeywordGap(owner.id, project.cuid, input());
        expect(
          result.rows.find((r) => r.normalizedKeyword === "shared ok")!.tracked,
        ).toBe(true);
        expect(
          result.rows.find((r) => r.normalizedKeyword === "only mine")!.tracked,
        ).toBe(false);
      });
    });

    it("suggests the brand rules of the project before the domain labels", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await db.insert(projectBrandRules).values([
          {
            projectId: project.id,
            effect: "brand",
            mode: "contains",
            term: "Muster Haus",
            normalizedTerm: "muster haus",
          },
          {
            projectId: project.id,
            effect: "not_brand",
            mode: "contains",
            term: "Musterbrief",
            normalizedTerm: "musterbrief",
          },
        ]);
        const result = await gap.runKeywordGap(owner.id, project.cuid, input());
        expect(result.suggestedBrandTerms[0]).toBe("muster haus");
        expect(result.suggestedBrandTerms).not.toContain("musterbrief");
        expect(result.suggestedBrandTerms).toContain("rivale");
      });
    });

    it("keeps rule modes and 'not brand' exceptions out of substring hiding", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const rule = (
          effect: "brand" | "not_brand",
          mode: "contains" | "exact" | "starts_with",
          term: string,
        ) => ({
          projectId: project.id,
          effect,
          mode,
          term,
          normalizedTerm: term,
        });
        await db
          .insert(projectBrandRules)
          .values([
            rule("brand", "exact", "only mine"),
            rule("brand", "exact", "example"),
            rule("brand", "contains", "shared"),
            rule("not_brand", "exact", "shared ok"),
          ]);
        fake.ranked.set(
          "rivale.de",
          fixed([
            ["shared ok", 4],
            ["shared two", 5],
            ["only mine", 2],
            ["only mine today", 3],
          ]),
        );
        const result = await gap.runKeywordGap(owner.id, project.cuid, input());

        // The own domain is named by an "exact" rule only: not a substring.
        expect(result.suggestedBrandTerms).not.toContain("example");
        expect(result.suggestedBrandTerms).not.toContain("only mine");
        const brandOf = (keyword: string) =>
          result.rows.find((r) => r.normalizedKeyword === keyword)!.brand;
        expect(brandOf("only mine")).toBe("brand");
        expect(brandOf("only mine today")).toBeUndefined();
        expect(brandOf("shared two")).toBe("brand");
        expect(brandOf("shared ok")).toBe("exception");

        const shown = filterRows(result.rows, {
          brandTerms: result.suggestedBrandTerms,
        }).map((r) => r.normalizedKeyword);
        expect(shown).toContain("shared ok");
        expect(shown).toContain("only mine today");
        expect(shown).not.toContain("only mine");
        expect(shown).not.toContain("shared two");
      });
    });

    it("keeps the competitors' names when there are 20 or more brand rules", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await db.insert(projectBrandRules).values(
          Array.from({ length: 25 }, (_, i) => ({
            projectId: project.id,
            effect: "brand" as const,
            mode: "contains" as const,
            term: `marke ${i + 10}`,
            normalizedTerm: `marke ${i + 10}`,
          })),
        );
        const result = await gap.runKeywordGap(owner.id, project.cuid, input());
        expect(result.suggestedBrandTerms).toHaveLength(20);
        expect(result.suggestedBrandTerms).toEqual(
          expect.arrayContaining(["example", "rivale"]),
        );
      });
    });

    it("suggests the first label of each compared domain as brand terms", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const result = await gap.runKeywordGap(owner.id, project.cuid, input());
        expect(result.suggestedBrandTerms).toEqual(
          expect.arrayContaining(["example", "rivale"]),
        );
      });
    });
  });

  describe("incomplete lists", () => {
    it("leaves the state open for keywords that only a missing competitor list could decide", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        fake.failWhen = (c) =>
          c.body.target === "rivale.de"
            ? { statusCode: 50000, cost: 0.012 }
            : null;
        fake.ranked.set(
          "andere.de",
          fixed([
            ["shared ok", 4],
            ["other topic", 1],
          ]),
        );
        const result = await gap.runKeywordGap(
          owner.id,
          project.cuid,
          input({ competitors: ["rivale.de", "andere.de"] }),
        );
        const by = Object.fromEntries(
          result.rows.map((r) => [r.normalizedKeyword, r]),
        );
        // "only mine" would be own_only, but rivale.de could rank for it
        expect(by["only mine"]).toMatchObject({ state: null, certain: false });
        expect(by["shared ok"]).toMatchObject({
          state: "shared",
          certain: true,
        });
        expect(by["other topic"]).toMatchObject({ state: "missing" });
        expect(result.undecided).toBeGreaterThan(0);
        expect(result.counts.own_only).toBe(0);
        expect(result.missing).toEqual([
          { domain: "rivale.de", reason: "failed" },
        ]);
      });
    });

    it("marks a missing keyword as uncertain while the own list is cut off, and certain when it is fully loaded", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        fake.ranked.set("example.com", generated("own", 48_210));
        const cut = await gap.runKeywordGap(owner.id, project.cuid, input());
        expect(cut.domains.find((d) => d.role === "own")!.truncated).toBe(true);
        const row = cut.rows.find(
          (r) => r.normalizedKeyword === "wärmepumpe kosten",
        )!;
        expect(row).toMatchObject({ state: "missing", certain: false });
        expect(cut.uncertainCounts.missing).toBe(cut.counts.missing);

        const file = await exporter.exportKeywordGap(owner.id, project.cuid, {
          searchCuid: cut.searchCuid!,
          format: "csv",
          locale: "en",
          view: "missing",
        });
        expect(file.body).toContain("Uncertain");
        const hidden = await exporter.exportKeywordGap(owner.id, project.cuid, {
          searchCuid: cut.searchCuid!,
          format: "csv",
          locale: "en",
          view: "missing",
          filter: { hideUncertain: true },
        });
        expect(hidden.rows).toBe(0);
      });
    });

    it("keeps a fully loaded own list exactly as before", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const result = await gap.runKeywordGap(owner.id, project.cuid, input());
        expect(result.rows.every((r) => r.certain)).toBe(true);
        expect(result.uncertainCounts).toEqual({
          missing: 0,
          weak: 0,
          shared: 0,
          own_only: 0,
        });
        expect(result.undecided).toBe(0);
      });
    });

    it("goes on to the next block when the provider's total says so, although a row of the first block was unusable", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        fake.ranked.set("rivale.de", {
          total: 1200,
          item: (i) =>
            i === 3
              ? { keyword_data: { keyword: "" } }
              : rankedItem(`row ${i}`, i + 1),
        });
        const result = await gap.runKeywordGap(owner.id, project.cuid, input());
        const rival = result.domains.find((d) => d.domain === "rivale.de")!;
        expect(rankedCalls("rivale.de").map((c) => c.body.offset)).toEqual([
          0, 500,
        ]);
        expect(rival).toMatchObject({
          status: "complete",
          loadedRows: 999,
          totalRows: 1200,
          truncated: true,
        });
      });
    });

    it("sends a second sort rule so rows of equal traffic keep one order between the blocks", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await gap.runKeywordGap(owner.id, project.cuid, input());
        for (const call of rankedCalls()) {
          expect(call.body.order_by).toEqual([
            "ranked_serp_element.serp_item.etv,desc",
            "keyword_data.keyword,asc",
          ]);
        }
      });
    });
  });

  describe("market", () => {
    it("treats de and DE as one market: paid once, and the spelling of the coverage list goes out", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await gap.runKeywordGap(
          owner.id,
          project.cuid,
          input({ languageCode: "DE" }),
        );
        const again = await gap.runKeywordGap(
          owner.id,
          project.cuid,
          input({ languageCode: "de" }),
        );
        expect(rankedCalls()).toHaveLength(2);
        expect(again.market.languageCode).toBe("de");
        expect(await db.select().from(researchSearches)).toHaveLength(1);
        for (const call of rankedCalls()) {
          expect(call.body.language_code).toBe("de");
        }
      });
    });

    it("lets a market with unknown coverage through: nobody has said it is uncovered", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await db.insert(dataforseoLocations).values({
          locationCode: 2250,
          locationName: "France",
          countryIsoCode: "FR",
          locationType: "Country",
          defaultLanguageCode: "fr",
          labsLanguageCodes: null,
        });
        const result = await gap.runKeywordGap(
          owner.id,
          project.cuid,
          input({ locationCode: 2250, languageCode: "fr" }),
        );
        expect(result.market.coverage).toBe("unknown");
        expect(rankedCalls().length).toBeGreaterThan(0);
      });
    });
  });

  describe("stored entry", () => {
    it("is not shrunk by a later, smaller run while the larger one is cached, and keeps its view", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        fake.ranked.set("rivale.de", generated("big", 48_210));
        const view = { tab: "weak" as const, sort: "keyword" as const };
        const large = await gap.runKeywordGap(
          owner.id,
          project.cuid,
          input({ rowsPerDomain: 3000, view }),
        );
        const [afterLarge] = await db.select().from(researchSearches);
        const small = await gap.runKeywordGap(owner.id, project.cuid, input());
        expect(small.searchCuid).toBe(large.searchCuid);
        const [stored] = await db.select().from(researchSearches);
        expect(stored!.resultRows).toBe(afterLarge!.resultRows);
        expect(stored!.params).toMatchObject({ rowsPerDomain: 3000, view });
        const opened = await gap.openKeywordGap(
          owner.id,
          project.cuid,
          small.searchCuid!,
        );
        if (opened.expired) throw new Error("expected a result");
        expect(opened.result.rowsPerDomain).toBe(3000);
        expect(opened.result.view).toEqual(view);
      });
    });

    it("takes the smaller run when the blocks of the larger one are gone", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        fake.ranked.set("rivale.de", generated("big", 48_210));
        await gap.runKeywordGap(
          owner.id,
          project.cuid,
          input({ rowsPerDomain: 3000 }),
        );
        await db.delete(providerResponseCache);
        const redis = getRedis();
        const keys = await redis.keys("provider:*");
        if (keys.length > 0) await redis.del(...keys);
        await gap.runKeywordGap(owner.id, project.cuid, input());
        const [stored] = await db.select().from(researchSearches);
        expect(stored!.params).toMatchObject({ rowsPerDomain: 1000 });
      });
    });

    it("reopens after the project's domain changed, with the own host it was made with", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const run = await gap.runKeywordGap(owner.id, project.cuid, input());
        await db
          .update(projects)
          .set({ rootUrl: "https://new-name.example" })
          .where(eq(projects.cuid, project.cuid));
        const opened = await gap.openKeywordGap(
          owner.id,
          project.cuid,
          run.searchCuid!,
        );
        if (opened.expired) throw new Error("expected a result");
        expect(opened.result.domains[0]).toMatchObject({
          domain: "example.com",
          role: "own",
          status: "complete",
        });
        // a new run on the new domain is another comparison
        fake.ranked.set("new-name.example", fixed([["x", 1]]));
        const fresh = await gap.runKeywordGap(owner.id, project.cuid, input());
        expect(fresh.searchCuid).not.toBe(run.searchCuid);
      });
    });

    it("is not moved up the history by an export, but by a reopen", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const run = await gap.runKeywordGap(owner.id, project.cuid, input());
        const lastRun = async () =>
          (await db.select().from(researchSearches))[0]!.lastRunAt.getTime();
        const first = await lastRun();
        await new Promise((resolve) => setTimeout(resolve, 15));
        await exporter.exportKeywordGap(owner.id, project.cuid, {
          searchCuid: run.searchCuid!,
          format: "csv",
          locale: "en",
        });
        expect(await lastRun()).toBe(first);
        await gap.openKeywordGap(owner.id, project.cuid, run.searchCuid!);
        expect(await lastRun()).toBeGreaterThan(first);
      });
    });
  });

  describe("history", () => {
    it("shows the cost of both kinds to an owner only while owners may see amounts", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const history = await import("../history");
        const discovery = await import("../competitor-discovery");
        fake.competitors = [
          {
            domain: "rivale.de",
            keywords_count: 1,
            etv: 1,
            avg_position: 1,
            visibility: 0.1,
          },
        ];
        await gap.runKeywordGap(owner.id, project.cuid, input());
        await discovery.runCompetitorDiscovery(owner.id, project.cuid, {
          keywords: ["a b"],
          locationCode: DE,
          languageCode: "de",
        });
        const costs = async () =>
          [gap.KEYWORD_GAP_KIND, discovery.DISCOVERY_RESEARCH_KIND].map(
            async (kind) =>
              (await history.listSearches(owner.id, project.cuid, kind))[0]!
                .costUsd,
          );
        for (const cost of await Promise.all(await costs())) {
          expect(cost).toBeGreaterThan(0);
        }
        await makeAdmin();
        await updateInstanceSettings("admin-1", {
          "spend.ownersSeeAmounts": false,
        });
        for (const cost of await Promise.all(await costs())) {
          expect(cost).toBeNull();
        }
      });
    });
  });

  describe("history, reopen and export", () => {
    it("stores the view with the search so a paid view reopens exactly, and never as identity", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const view = {
          tab: "weak" as const,
          sort: "volume" as const,
          direction: "asc" as const,
          filter: { q: "shared", brandTerms: ["example"] },
        };
        const first = await gap.runKeywordGap(
          owner.id,
          project.cuid,
          input({ view }),
        );
        expect(first.view).toEqual(view);
        const second = await gap.runKeywordGap(
          owner.id,
          project.cuid,
          input({ view: { tab: "missing" } }),
        );
        expect(second.searchCuid).toBe(first.searchCuid);
        expect(await db.select().from(researchSearches)).toHaveLength(1);
        const opened = await gap.openKeywordGap(
          owner.id,
          project.cuid,
          first.searchCuid!,
        );
        expect(opened.expired).toBe(false);
        if (!opened.expired)
          expect(opened.result.view).toEqual({ tab: "missing" });
      });
    });

    it("treats competitors in another order as the same comparison", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const a = await gap.runKeywordGap(
          owner.id,
          project.cuid,
          input({ competitors: ["rivale.de", "andere.de"] }),
        );
        const b = await gap.runKeywordGap(
          owner.id,
          project.cuid,
          input({ competitors: ["andere.de", "RIVALE.de"] }),
        );
        expect(b.searchCuid).toBe(a.searchCuid);
        expect(rankedCalls("rivale.de")).toHaveLength(1);
      });
    });

    it("reopens from the cache for free and is expired only when no domain has anything left", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const run = await gap.runKeywordGap(owner.id, project.cuid, input());
        const opened = await gap.openKeywordGap(
          owner.id,
          project.cuid,
          run.searchCuid!,
        );
        expect(opened).toMatchObject({ expired: false, estimate: null });
        expect(rankedCalls()).toHaveLength(2);

        await db.delete(providerResponseCache);
        const redis = getRedis();
        const keys = await redis.keys("provider:*");
        if (keys.length > 0) await redis.del(...keys);
        const gone = await gap.openKeywordGap(
          owner.id,
          project.cuid,
          run.searchCuid!,
        );
        expect(gone.expired).toBe(true);
        await expect(
          exporter.exportKeywordGap(owner.id, project.cuid, {
            searchCuid: run.searchCuid!,
            format: "csv",
            locale: "en",
          }),
        ).rejects.toMatchObject({
          statusCode: 409,
          data: { code: "result_expired" },
        });
        expect(rankedCalls()).toHaveLength(2);
      });
    });

    it("exports the tab with the state and a rank column per domain, without credentials", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const run = await gap.runKeywordGap(owner.id, project.cuid, input());
        process.env.DATAFORSEO_LOGIN = "";
        const file = await exporter.exportKeywordGap(owner.id, project.cuid, {
          searchCuid: run.searchCuid!,
          format: "csv",
          locale: "en",
          view: "missing",
        });
        expect(file.rows).toBe(1);
        expect(file.total).toBe(4);
        expect(file.body).toContain("wärmepumpe kosten");
        expect(file.body).not.toContain("only mine");
        expect(file.body).toContain("rivale.de");
        expect(file.fileName).toContain("missing");
        expect(file.missing).toEqual([]);
      });
    });

    it("lists the 20 most recent searches of the kind at most", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const history = await import("../history");
        for (let i = 0; i < 22; i += 1) {
          fake.ranked.set(`c${i}.de`, fixed([["x", 1]]));
          await gap.runKeywordGap(
            owner.id,
            project.cuid,
            input({ competitors: [`c${i}.de`] }),
          );
        }
        const list = await history.listSearches(
          owner.id,
          project.cuid,
          gap.KEYWORD_GAP_KIND,
        );
        expect(list).toHaveLength(20);
      });
    });
  });

  it("refuses a market the provider does not cover with 422 and sends nothing", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      await db.insert(dataforseoLocations).values({
        locationCode: 2000,
        locationName: "Nowhere",
        countryIsoCode: "XX",
        locationType: "Country",
        defaultLanguageCode: "xx",
        labsLanguageCodes: ["en"],
      });
      await expect(
        gap.runKeywordGap(
          owner.id,
          project.cuid,
          input({ locationCode: 2000, languageCode: "xx" }),
        ),
      ).rejects.toMatchObject({
        statusCode: 422,
        data: { code: "market_not_covered" },
      });
      expect(fake.sent).toHaveLength(0);
    });
  });

  describe("old results stay viewable", () => {
    const run = async () => {
      const { owner, project } = await setup();
      const first = await gap.runKeywordGap(owner.id, project.cuid, input());
      await ageAnswers();
      return { owner, project, first };
    };
    const reopen = async (
      owner: { id: string },
      projectCuid: string,
      searchCuid: string,
    ) => {
      const opened = await gap.openKeywordGap(
        owner.id,
        projectCuid,
        searchCuid,
      );
      if (opened.expired) throw new Error("expected a result");
      return opened;
    };

    it("reopens after the cache time with all rows, stale per domain, and a price that is not zero", async () => {
      await withCleanDb(async () => {
        const { owner, project, first } = await run();
        const [fetchedAt] = await storedFetchTimes();
        expect(first.stale).toBe(false);
        expect(first.domains.map((d) => d.stale)).toEqual([false, false]);

        const opened = await reopen(owner, project.cuid, first.searchCuid!);

        expect(opened.result).toMatchObject({
          stale: true,
          costUsd: 0,
          complete: true,
          fetchedAt,
        });
        expect(opened.result.rows).toEqual(first.rows);
        expect(opened.result.domains.map((d) => d.stale)).toEqual([true, true]);
        expect(
          opened.result.domains.every((d) => d.fetchedAt! >= fetchedAt!),
        ).toBe(true);
        // What a run would cost now: the old blocks are not free.
        expect(opened.estimate).toMatchObject({ cached: false });
        expect(opened.estimate!.expectedUsd).toBeGreaterThan(0);
        expect(rankedCalls()).toHaveLength(2);
      });
    });

    it("never prices an expired block at zero, and pays the same comparison again", async () => {
      await withCleanDb(async () => {
        const { owner, project, first } = await run();

        const estimate = await gap.estimateKeywordGap(
          owner.id,
          project.cuid,
          input(),
        );
        expect(estimate.cached).toBe(false);
        expect(estimate.domains.map((d) => d.cachedBlocks)).toEqual([0, 0]);
        await expect(
          gap.runKeywordGap(owner.id, project.cuid, input(), { maxCostUsd: 0 }),
        ).rejects.toMatchObject({
          statusCode: 422,
          data: { code: "cost_above_max" },
        });
        const again = await gap.runKeywordGap(owner.id, project.cuid, input());

        expect(again.costUsd).toBeGreaterThan(0);
        expect(rankedCalls()).toHaveLength(4);
        const opened = await reopen(owner, project.cuid, first.searchCuid!);
        expect(opened).toMatchObject({ estimate: null });
        expect(opened.result.stale).toBe(false);
      });
    });

    it("keeps each domain's own age when only one was refreshed", async () => {
      await withCleanDb(async () => {
        const { owner, project, first } = await run();
        fake.failWhen = (call) =>
          call.body.target === "rivale.de"
            ? { statusCode: 50000, cost: 0 }
            : null;

        await gap.runKeywordGap(owner.id, project.cuid, input());

        const opened = await reopen(owner, project.cuid, first.searchCuid!);
        expect(opened.result.rows).toEqual(first.rows);
        expect(opened.result.domains.map((d) => d.stale)).toEqual([
          false,
          true,
        ]);
        expect(opened.result.stale).toBe(true);
        expect(opened.result.fetchedAt).toBe(
          opened.result.domains[1]!.fetchedAt,
        );
        expect(
          opened.result.domains[0]!.fetchedAt! >
            opened.result.domains[1]!.fetchedAt!,
        ).toBe(true);
      });
    });

    /** Makes the refresh of one block of one domain fail. */
    const failBlock = (host: string, offset: number) => {
      fake.failWhen = (call) =>
        call.body.target === host && call.body.offset === offset
          ? { statusCode: 50000, cost: 0 }
          : null;
    };
    /** `total` own rows; `wandering` stands at `rank`. */
    const ownList = (total: number, rank: number): FakeRanked => ({
      total,
      item: (i) => rankedItem(i === rank - 1 ? "wandering" : `own ${i}`, i + 1),
    });

    it("is not sure a keyword is missing when the own blocks come from different fetches", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        fake.ranked.set("example.com", ownList(600, 490));
        fake.ranked.set("rivale.de", fixed([["wandering", 1]]));
        const first = await gap.runKeywordGap(owner.id, project.cuid, input());
        await ageAnswers();
        // The keyword moved to the second block, whose refresh fails.
        fake.ranked.set("example.com", ownList(600, 510));
        failBlock("example.com", 500);
        await gap.runKeywordGap(owner.id, project.cuid, input());

        const check = async () => {
          const { result } = await reopen(
            owner,
            project.cuid,
            first.searchCuid!,
          );
          expect(result.domains[0]).toMatchObject({ loadedRows: 600 });
          expect(
            result.rows.find((r) => r.normalizedKeyword === "wandering"),
          ).toMatchObject({ state: "missing", certain: false });
          expect(result.uncertainCounts.missing).toBeGreaterThan(0);
          expect(result.complete).toBe(false);
        };
        await check();
        // Both blocks are old by now, and still not one list.
        await ageAnswers();
        await check();
      });
    });

    it("keeps the old second block when the total changed and its refresh fails", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        fake.ranked.set("example.com", generated("own", 742));
        const first = await gap.runKeywordGap(owner.id, project.cuid, input());
        await ageAnswers();
        fake.ranked.set("example.com", generated("own", 745));
        failBlock("example.com", 500);
        await gap.runKeywordGap(owner.id, project.cuid, input());

        const { result } = await reopen(owner, project.cuid, first.searchCuid!);

        expect(result.domains[0]).toMatchObject({
          loadedRows: 742,
          totalRows: 745,
          truncated: true,
        });
        expect(result.rows.some((r) => r.keyword === "own 741")).toBe(true);
        expect(result.complete).toBe(false);
      });
    });

    it("reads the newer second block when two row counts are stored", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        fake.ranked.set("example.com", generated("own", 745));
        const first = await gap.runKeywordGap(owner.id, project.cuid, input());
        await ageAnswers();
        fake.ranked.set("example.com", generated("own", 742));
        await gap.runKeywordGap(owner.id, project.cuid, input());

        const { result } = await reopen(owner, project.cuid, first.searchCuid!);

        expect(result.domains[0]).toMatchObject({
          loadedRows: 742,
          truncated: false,
          stale: false,
        });
        expect(result.complete).toBe(true);
      });
    });

    it.each([2345, 2600])(
      "does not shrink a large comparison after a smaller run when the total is %i now",
      async (total) => {
        await withCleanDb(async () => {
          const { owner, project } = await setup();
          fake.ranked.set("rivale.de", generated("big", 2340));
          const large = await gap.runKeywordGap(
            owner.id,
            project.cuid,
            input({ rowsPerDomain: 3000 }),
          );
          await ageAnswers();
          fake.ranked.set("rivale.de", generated("big", total));

          await gap.runKeywordGap(owner.id, project.cuid, input());

          const { result } = await reopen(
            owner,
            project.cuid,
            large.searchCuid!,
          );
          expect(result.rowsPerDomain).toBe(3000);
          expect(result.domains[1]).toMatchObject({ loadedRows: 2340 });
          expect(result.complete).toBe(false);
        });
      },
    );

    it("exports an old comparison and saves from it without overwriting newer metrics", async () => {
      await withCleanDb(async () => {
        const { owner, project, first } = await run();
        const [fetchedAt] = await storedFetchTimes();

        const file = await exporter.exportKeywordGap(owner.id, project.cuid, {
          searchCuid: first.searchCuid!,
          format: "csv",
          locale: "en",
        });
        expect(file.rows).toBe(first.rows.length);
        expect(file.fileName).toContain(`-${fetchedAt!.slice(0, 10)}.csv`);

        const save = (keyword: string) =>
          saved.saveKeywords(owner.id, project.cuid, {
            from: { kind: "competitor", searchCuid: first.searchCuid! },
            keywords: [keyword],
          });
        expect(await save("shared ok")).toEqual({
          created: 1,
          updated: 0,
          withoutMetrics: 0,
        });
        const [old] = await db.select().from(projectKeywordMetrics);
        expect(old!.fetchedAt.getTime()).toBeLessThan(
          Date.now() - 2 * 86_400_000,
        );

        const newer = new Date();
        await db
          .update(projectKeywordMetrics)
          .set({ volume: 7, fetchedAt: newer });
        await save("shared ok");
        const [kept] = await db.select().from(projectKeywordMetrics);
        expect(kept).toMatchObject({ volume: 7, fetchedAt: newer });
        expect(rankedCalls()).toHaveLength(2);
      });
    });
  });
});
