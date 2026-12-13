import { readFileSync } from "node:fs";

import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  dataforseoLocations,
  projectKeywordMetrics,
  providerCostEntries,
  providerResponseCache,
  researchSearches,
  user,
} from "#server/db/schema.postgres";
import { getRedis } from "#server/infra/redis";
import {
  DataForSeoTransportError,
  setDataForSeoTransport,
  type DataForSeoTransport,
} from "#server/infra/provider/dataforseo-http";
import { asSystem } from "#server/services/context";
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
import { describeIntegration, withCleanDb } from "#server/test/harness";

const mocks = vi.hoisted(() => ({ sendEmail: vi.fn(async () => undefined) }));
vi.mock("#server/emails/send", () => ({ sendEmail: mocks.sendEmail }));

const { runDailyMaintenance } = await import(
  "#server/services/provider/maintenance"
);
const { setProjectSpendLimit } = await import(
  "#server/services/spend/project-spend"
);
const { updateInstanceSettings } = await import(
  "#server/services/settings/instance-settings"
);
const { fetchAdsSearchVolume, fetchKeywordOverview, KEYWORD_RESEARCH_TIMEOUT_MS } =
  await import("#server/services/provider/calls/keyword-research");
const { LOCK_TTL_SECONDS } = await import("#server/services/provider/cache");
const research = await import("../keyword-research");
const history = await import("../history");
const metrics = await import("../keyword-metrics");
const exporter = await import("../keyword-research-export");

type Sent = { path: string; body: Record<string, unknown> };

let sent: Sent[] = [];
/** Rows a Labs list call returns, by endpoint and keyword. Default: `rows` fake rows. */
let labsRows: (path: string, keyword: string, limit: number) => string[] = (
  _path,
  keyword,
  limit,
) => Array.from({ length: Math.min(limit, 12) }, (_, i) => `${keyword} ${path_i(i)}`);
let adsVolume: (keyword: string) => Record<string, unknown> | null = (keyword) => ({
  keyword,
  search_volume: 10,
  cpc: 0.5,
  competition: "LOW",
  competition_index: 20,
  monthly_searches: [{ year: 2026, month: 1, search_volume: 10 }],
});

function path_i(i: number): string {
  return `idea${i}`;
}

/** Keywords the fake provider has no clickstream volume for. */
let noClickstream: (keyword: string) => boolean = () => false;
/** What the fake Google Ads ideas endpoint returns, in the provider's order. */
let adsIdeasRows: ((keyword: string) => Record<string, unknown>[]) | null = null;

function labsItem(keyword: string, position: number, clickstream = false) {
  const volume = 1000 - position * 10;
  const months = (v: number) => [{ year: 2026, month: 1, search_volume: v }];
  return {
    keyword,
    keyword_info: {
      search_volume: volume,
      cpc: 0.3,
      competition: 0.4,
      monthly_searches: months(900),
    },
    // With clickstream data on the provider adds separate objects and leaves
    // keyword_info as the plain Google Ads value.
    ...(clickstream && !noClickstream(keyword)
      ? {
          keyword_info_normalized_with_clickstream: {
            search_volume: Math.round(volume * 0.6),
            is_normalized: true,
            monthly_searches: months(540),
          },
          clickstream_keyword_info: { search_volume: volume * 100 },
        }
      : {}),
    keyword_properties: { keyword_difficulty: 30 + position },
    search_intent_info: { main_intent: "informational" },
  };
}

/**
 * The provider's rules for Google Ads keywords, written down independently of
 * the code under test: the symbols of its help article, any 4-byte character,
 * 80 characters, 10 words. One refused keyword fails the whole request.
 */
function providerRefusesAdsKeyword(keyword: string): boolean {
  return (
    keyword.length > 80 ||
    keyword.split(" ").length > 10 ||
    /[,!@%^(){}=;~`<>?\\|]/.test(keyword) ||
    [...keyword].some((c) => (c.codePointAt(0) ?? 0) > 0xffff)
  );
}

const refusedAnswer = (cost: number, sentCount: number) => ({
  status: 200,
  json: {
    status_code: 20000,
    cost,
    tasks: [
      {
        id: `refused-${sentCount}`,
        status_code: 40501,
        status_message: "Invalid Field: 'keywords'.",
        cost,
      },
    ],
  },
});

function answer(items: unknown[], cost: number) {
  return {
    status_code: 20000,
    cost,
    tasks: [
      {
        id: `task-${sent.length}`,
        status_code: 20000,
        cost,
        result: [{ items_count: items.length, items }],
      },
    ],
  };
}

const transport: DataForSeoTransport = async (request) => {
  const path = new URL(request.url).pathname;
  const body = (JSON.parse(request.body ?? "[]") as Record<string, unknown>[])[0]!;
  sent.push({ path, body });

  if (path.endsWith("/keyword_overview/live")) {
    const keywords = body.keywords as string[];
    if (keywords.some((k) => k.length > 80 || k.split(" ").length > 10)) {
      return refusedAnswer(0.012, sent.length);
    }
    return {
      status: 200,
      json: answer(
        keywords.map((k, i) => labsItem(k, i, body.include_clickstream_data === true)),
        0.012 + 0.00012 * keywords.length,
      ),
    };
  }
  if (
    path.endsWith("/keyword_suggestions/live") ||
    path.endsWith("/keyword_ideas/live") ||
    path.endsWith("/related_keywords/live")
  ) {
    const keyword = (body.keyword ?? (body.keywords as string[])[0]) as string;
    const names = labsRows(path, keyword, body.limit as number);
    const items =
      path.endsWith("/related_keywords/live")
        ? names.map((n, i) => ({
            keyword_data: labsItem(n, i, body.include_clickstream_data === true),
            depth: 1,
          }))
        : names.map((n, i) => labsItem(n, i, body.include_clickstream_data === true));
    return { status: 200, json: answer(items, 0.012 + 0.00012 * items.length) };
  }
  if (path.endsWith("/keywords_for_keywords/live")) {
    const keyword = (body.keywords as string[])[0]!;
    if (providerRefusesAdsKeyword(keyword)) return refusedAnswer(0.09, sent.length);
    if (adsIdeasRows) {
      return {
        status: 200,
        json: {
          status_code: 20000,
          cost: 0.09,
          tasks: [
            { id: `ads-${sent.length}`, status_code: 20000, cost: 0.09, result: adsIdeasRows(keyword) },
          ],
        },
      };
    }
    return {
      status: 200,
      json: {
        status_code: 20000,
        cost: 0.09,
        tasks: [
          {
            id: `ads-${sent.length}`,
            status_code: 20000,
            cost: 0.09,
            result: [
              { keyword: `${keyword} ads one`, search_volume: 500, cpc: 1.2, competition_index: 55 },
              { keyword: `${keyword} ads two`, search_volume: 0, cpc: null, competition_index: null },
            ],
          },
        ],
      },
    };
  }
  if (path.endsWith("/search_volume/live")) {
    const keywords = body.keywords as string[];
    if (keywords.some(providerRefusesAdsKeyword) || keywords.length > 1000) {
      return refusedAnswer(0.09, sent.length);
    }
    const rows = keywords
      .map((k) => adsVolume(k))
      .filter((row): row is Record<string, unknown> => row !== null);
    return {
      status: 200,
      json: {
        status_code: 20000,
        cost: 0.09,
        tasks: [
          { id: `vol-${sent.length}`, status_code: 20000, cost: 0.09, result: rows },
        ],
      },
    };
  }
  throw new Error(`unexpected path ${path}`);
};

async function clearRedis() {
  const redis = getRedis();
  // Cache, locks and the account-wide request budget of the Google Ads endpoints.
  const keys = await redis.keys("provider:*");
  if (keys.length > 0) await redis.del(...keys);
}

const DE = 2276;
const JENA = 1003846;
const PERU = 2604;

async function seedLocations() {
  await db.insert(dataforseoLocations).values([
    {
      locationCode: DE,
      locationName: "Germany",
      countryIsoCode: "DE",
      locationType: "Country",
      defaultLanguageCode: "de",
      labsLanguageCodes: ["de", "en"],
    },
    {
      locationCode: JENA,
      locationName: "Jena,Thuringia,Germany",
      locationCodeParent: DE,
      countryIsoCode: "DE",
      locationType: "City",
      defaultLanguageCode: "de",
    },
    {
      locationCode: PERU,
      locationName: "Peru",
      countryIsoCode: "PE",
      locationType: "Country",
      defaultLanguageCode: "es",
      labsLanguageCodes: [],
    },
  ]);
}

async function setup() {
  await seedLocations();
  const owner = await makeUser();
  const project = await makeProject({ userId: owner.id });
  return { owner, project };
}

const savedEnv = {
  login: process.env.DATAFORSEO_LOGIN,
  password: process.env.DATAFORSEO_PASSWORD,
};

beforeEach(async () => {
  sent = [];
  noClickstream = () => false;
  adsIdeasRows = null;
  labsRows = (_path, keyword, limit) =>
    Array.from({ length: Math.min(limit, 12) }, (_, i) => `${keyword} ${path_i(i)}`);
  adsVolume = (keyword) => ({
    keyword,
    search_volume: 10,
    cpc: 0.5,
    competition: "LOW",
    competition_index: 20,
    monthly_searches: [{ year: 2026, month: 1, search_volume: 10 }],
  });
  process.env.DATAFORSEO_LOGIN = "test-login";
  process.env.DATAFORSEO_PASSWORD = "test-password";
  setDataForSeoTransport(transport);
  await clearRedis();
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

const search = (overrides: Record<string, unknown> = {}) => ({
  seeds: "hochzeit deko\nhochzeit torte",
  locationCode: DE,
  languageCode: "de",
  ...overrides,
});

const cheapestPaths = (paths: string[]) => paths.map((p) => p.split("/").at(-2));

describeIntegration("keyword research", () => {
  describe("estimate and run", () => {
    it("estimates 5 calls for 2 seeds in auto and sends nothing", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();

        const estimate = await research.estimateKeywordResearch(
          owner.id,
          project.cuid,
          search(),
        );

        expect(sent).toHaveLength(0);
        // 4 Labs lists of 75 rows + 1 overview of 2 keywords.
        expect(estimate.units).toBe(5);
        expect(estimate.expectedUsd).toBeCloseTo(4 * 0.021 + 0.01224, 6);
        expect(estimate.maxUsd).toBeGreaterThanOrEqual(estimate.expectedUsd);
        expect(estimate.coverage).toBe("full");
        expect(estimate.seeds).toEqual([
          { seed: "hochzeit deko", cached: false },
          { seed: "hochzeit torte", cached: false },
        ]);
        expect(estimate.pricesAsOf).toBe("2026-12-11");
        expect(await db.select().from(researchSearches)).toHaveLength(0);
      });
    });

    it("runs 5 calls for 2 seeds at 150 rows in auto, half the rows from each source", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();

        const result = await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search(),
        );

        expect(cheapestPaths(sent.map((s) => s.path)).sort()).toEqual([
          "keyword_ideas",
          "keyword_ideas",
          "keyword_overview",
          "keyword_suggestions",
          "keyword_suggestions",
        ]);
        const lists = sent.filter((s) => !s.path.includes("overview"));
        expect(lists.every((s) => s.body.limit === 75)).toBe(true);
        expect(lists.every((s) => s.body.location_code === DE)).toBe(true);

        expect(result.coverage).toBe("full");
        expect(result.seeds).toHaveLength(2);
        const [first] = result.seeds;
        expect(first!.requested).toBe(150);
        // Both sources return the same 12 keywords: the first source wins.
        expect(first!.returned).toBe(12);
        expect(first!.rows[0]).toMatchObject({
          keyword: "hochzeit deko idea0",
          volume: 1000,
          cpc: 0.3,
          competition: 0.4,
          difficulty: 30,
          intent: "informational",
          isTracked: false,
          isSaved: false,
        });
        expect(first!.overview).toMatchObject({ volume: 1000, difficulty: 30 });
        expect(first!.cached).toBe(false);
        expect(result.costUsd).toBeGreaterThan(0);

        const entries = await db.select().from(providerCostEntries);
        expect(entries).toHaveLength(5);
        expect(entries.every((e) => e.feature === "keyword_research")).toBe(true);
        expect(entries.every((e) => e.cached === false)).toBe(true);
      });
    });

    it("answers a repeat from the cache: no call, only free cached ledger entries, one history row", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const first = await research.runKeywordResearch(owner.id, project.cuid, search());
        const callsAfterFirst = sent.length;

        const second = await research.runKeywordResearch(owner.id, project.cuid, search());

        expect(sent).toHaveLength(callsAfterFirst);
        expect(second.costUsd).toBe(0);
        expect(second.seeds.every((s) => s.cached)).toBe(true);
        expect(second.search.cuid).toBe(first.search.cuid);
        const entries = await db.select().from(providerCostEntries);
        const repeated = entries.filter((e) => e.cached);
        expect(repeated).toHaveLength(5);
        expect(repeated.every((e) => e.costUsd === 0)).toBe(true);
        expect(await db.select().from(researchSearches)).toHaveLength(1);
        const [history] = await db.select().from(researchSearches);
        // The repeat keeps what the search cost when it was paid.
        expect(history!.costUsd).toBeCloseTo(first.costUsd, 6);
      });
    });

    it("estimates a cached search at 0", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await research.runKeywordResearch(owner.id, project.cuid, search());

        const estimate = await research.estimateKeywordResearch(owner.id, project.cuid, search());

        expect(estimate.expectedUsd).toBe(0);
        expect(estimate.maxUsd).toBe(0);
        expect(estimate.seeds.every((s) => s.cached)).toBe(true);
      });
    });

    it("switching 'group variants' costs nothing and adds no history row", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        labsRows = (_p, k) => [`${k} a b`, `${k} b a`, `${k} c`, `${k} d`, `${k} e`];
        await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "x" }));
        const calls = sent.length;

        const grouped = await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "x", groupVariants: true }),
        );

        expect(sent).toHaveLength(calls);
        expect(grouped.seeds[0]!.rows).toHaveLength(4);
        expect(grouped.seeds[0]!.rows[0]!.variants).toHaveLength(1);
        expect(await db.select().from(researchSearches)).toHaveLength(1);
      });
    });
  });

  describe("clickstream", () => {
    it("doubles the Labs price, sends the flag and keeps it with the kept metrics", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const plain = await research.estimateKeywordResearch(owner.id, project.cuid, search({ seeds: "x", source: "phrase" }));
        const refined = await research.estimateKeywordResearch(owner.id, project.cuid, search({ seeds: "x", source: "phrase", clickstream: true }));
        expect(refined.expectedUsd).toBeCloseTo(plain.expectedUsd * 2, 6);
        expect(refined.assumptions.map((a) => a.key)).toContain("clickstream");

        const run = await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "x", source: "phrase", clickstream: true }));

        expect(sent.every((s) => s.body.include_clickstream_data === true)).toBe(true);
        expect(run.clickstream).toBe(true);
        await metrics.keepResearchMetrics(owner.id, project.cuid, { searchCuid: run.search.cuid, seed: "x", keywords: ["x idea0"] });
        expect((await db.select().from(projectKeywordMetrics))[0]!.clickstream).toBe(true);
      });
    });

    it("sends no flag when off, and flags the related price as unverified when on", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "x", source: "phrase" }));
        expect(sent.some((s) => "include_clickstream_data" in s.body)).toBe(false);

        const related = await research.estimateKeywordResearch(owner.id, project.cuid, search({ seeds: "y", source: "related", clickstream: true }));
        expect(related.assumptions.map((a) => a.key)).toContain("priceUnverified");
      });
    });
  });

  describe("auto and the related call", () => {
    it("adds one related call when fewer than 5 rows come back", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        labsRows = (path, k) => (path.includes("related") ? [`${k} r1`, `${k} r2`] : [`${k} s1`]);

        const result = await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "solo" }));

        const related = sent.filter((s) => s.path.includes("related_keywords"));
        expect(related).toHaveLength(1);
        expect(related[0]!.body.depth).toBe(3);
        expect(result.seeds[0]!.rows.map((r) => r.keyword)).toEqual([
          "solo s1",
          "solo r1",
          "solo r2",
        ]);
      });
    });

    it("adds none when 5 rows come back", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        labsRows = (_p, k) => Array.from({ length: 5 }, (_, i) => `${k} n${i}`);

        await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "solo" }));

        expect(sent.some((s) => s.path.includes("related_keywords"))).toBe(false);
      });
    });

    it("prices the possible related call into the maximum only", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();

        const estimate = await research.estimateKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "solo" }),
        );

        // 2 lists of 75 rows + overview of 1 keyword; related (75 rows) is only possible.
        expect(estimate.expectedUsd).toBeCloseTo(2 * 0.021 + 0.01212, 6);
        expect(estimate.maxUsd).toBeCloseTo(estimate.expectedUsd + 0.021, 6);
        expect(estimate.assumptions.map((a) => a.key)).toContain("relatedMayFollow");
      });
    });

    it("uses one source when asked to", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();

        await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "x", source: "related", limit: 300 }));

        expect(cheapestPaths(sent.map((s) => s.path)).sort()).toEqual(["keyword_overview", "related_keywords"]);
        expect(sent.find((s) => s.path.includes("related"))!.body.limit).toBe(300);
      });
    });
  });

  describe("cost breakdown", () => {
    type Estimate = Awaited<
      ReturnType<typeof research.estimateKeywordResearch>
    >;
    const expectLinesToAddUp = (estimate: Estimate) => {
      const total = (key: "units" | "expectedUsd" | "maxUsd") =>
        estimate.breakdown.reduce((sum, row) => sum + row[key]!, 0);
      expect(total("units")).toBe(estimate.units);
      expect(total("expectedUsd")).toBeCloseTo(estimate.expectedUsd!, 9);
      expect(total("maxUsd")).toBeCloseTo(estimate.maxUsd!, 9);
    };
    const estimateOf = async (overrides: Record<string, unknown>) => {
      const { owner, project } = await setup();
      return research.estimateKeywordResearch(
        owner.id,
        project.cuid,
        search(overrides),
      );
    };

    it("has a line per seed, one for the terms and one for the city, adding up to the totals", async () => {
      await withCleanDb(async () => {
        const estimate = await estimateOf({ locationCode: JENA });

        expect(estimate.breakdown).toMatchObject([
          {
            kind: "seed",
            seed: "hochzeit deko",
            lists: ["phrase", "ideas"],
            units: 2,
            cached: false,
          },
          {
            kind: "seed",
            seed: "hochzeit torte",
            lists: ["phrase", "ideas"],
            units: 2,
            cached: false,
          },
          { kind: "overview", terms: 2, units: 1, cached: false },
          { kind: "local", units: 1, cached: false },
        ]);
        const [seed, , overview, local] = estimate.breakdown;
        expect(seed!.expectedUsd).toBeCloseTo(0.042, 9);
        // The related list `auto` may add belongs to the seed's maximum.
        expect(seed!.maxUsd).toBeCloseTo(0.063, 9);
        expect(overview!.expectedUsd).toBeCloseTo(0.01224, 9);
        expect(local!.expectedUsd).toBeCloseTo(0.09, 9);
        expectLinesToAddUp(estimate);
      });
    });

    it("lines up the Google Ads fallback the same way", async () => {
      await withCleanDb(async () => {
        const estimate = await estimateOf({
          seeds: "hotel",
          locationCode: PERU,
          languageCode: "es",
        });

        expect(estimate.breakdown).toMatchObject([
          { kind: "seed", seed: "hotel", lists: ["adsIdeas"], units: 1 },
          { kind: "overview", terms: 1, units: 1 },
        ]);
        expectLinesToAddUp(estimate);
      });
    });

    it("shows what the cache holds at 0 next to what is still to buy", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "hochzeit deko" }),
        );

        const estimate = await research.estimateKeywordResearch(
          owner.id,
          project.cuid,
          search(),
        );

        expect(estimate.breakdown).toMatchObject([
          {
            seed: "hochzeit deko",
            units: 0,
            cached: true,
            expectedUsd: 0,
            maxUsd: 0,
          },
          { seed: "hochzeit torte", units: 2, cached: false },
          { kind: "overview", terms: 2, units: 1, cached: false },
        ]);
        expectLinesToAddUp(estimate);
      });
    });

    it("has no amounts in the lines for an owner who may not see them", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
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
        await updateInstanceSettings("admin-1", {
          "spend.ownersSeeAmounts": false,
        });

        const estimate = await research.estimateKeywordResearch(
          owner.id,
          project.cuid,
          search(),
        );

        expect(estimate.expectedUsd).toBeNull();
        expect(estimate.breakdown.map((row) => row.units)).toEqual([2, 2, 1]);
        for (const row of estimate.breakdown) {
          expect(row.expectedUsd).toBeNull();
          expect(row.maxUsd).toBeNull();
        }
      });
    });
  });

  describe("wildcards", () => {
    it("rejects * and * * with wildcard_needs_word", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        for (const seeds of ["*", "* *"]) {
          await expect(
            research.runKeywordResearch(owner.id, project.cuid, search({ seeds })),
          ).rejects.toMatchObject({
            statusCode: 400,
            data: { code: "wildcard_needs_word" },
            message: "A wildcard seed needs at least one fixed word",
          });
        }
        expect(sent).toHaveLength(0);
      });
    });

    it("uses phrase match with the literal words and keeps only matching rows", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        labsRows = () => [
          "best food for dogs",
          "best dry food for dogs",
          "best for dogs",
          "buy best food for dogs",
          "best food for dogs today",
        ];

        const result = await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "best * for dogs" }),
        );

        const lists = sent.filter((s) => s.path.includes("keyword_suggestions"));
        expect(lists).toHaveLength(1);
        expect(lists[0]!.body.keyword).toBe("best for dogs");
        expect(lists[0]!.body.limit).toBe(150);
        expect(sent.some((s) => s.path.includes("keyword_ideas"))).toBe(false);
        // No overview for a pattern.
        expect(sent.some((s) => s.path.includes("overview"))).toBe(false);
        expect(result.seeds[0]!.rows.map((r) => r.keyword)).toEqual([
          "best food for dogs",
          "best dry food for dogs",
        ]);
        expect(result.seeds[0]!.notice).toBe("wildcard_filtered");
        expect(result.seeds[0]!.overview).toBeNull();
      });
    });

    it("is refused with 422 in a market without full coverage", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await expect(
          research.runKeywordResearch(
            owner.id,
            project.cuid,
            search({ seeds: "best * for dogs", locationCode: PERU, languageCode: "es" }),
          ),
        ).rejects.toMatchObject({ statusCode: 422, data: { code: "wildcard_not_supported" } });
      });
    });
  });

  describe("missing metrics", () => {
    it("keeps null for what the provider omits and 0 for a real zero", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const customTransport: DataForSeoTransport = async (request) => {
          const path = new URL(request.url).pathname;
          sent.push({ path, body: {} });
          if (path.includes("overview")) return transport(request);
          return {
            status: 200,
            json: answer(
              [
                {
                  keyword: "zero volume",
                  keyword_info: { search_volume: 0, cpc: 0 },
                  keyword_properties: { keyword_difficulty: null },
                },
                { keyword: "nothing at all", keyword_info: null },
              ],
              0.0124,
            ),
          };
        };
        setDataForSeoTransport(customTransport);

        const result = await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "x", source: "phrase" }),
        );

        const [zero, nothing] = result.seeds[0]!.rows;
        expect(zero).toMatchObject({ volume: 0, cpc: 0, difficulty: null, intent: null });
        expect(nothing).toMatchObject({ volume: null, cpc: null, competition: null, difficulty: null, intent: null, monthlySearches: null });
      });
    });
  });

  describe("coverage", () => {
    it("falls back to Google Ads in a basic market: volume and CPC, no difficulty or intent", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();

        const estimate = await research.estimateKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "hotel", locationCode: PERU, languageCode: "es" }),
        );
        expect(estimate.coverage).toBe("basic");
        // Ideas task + overview volume task, both Google Ads live.
        expect(estimate.expectedUsd).toBeCloseTo(0.18, 6);

        const result = await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "hotel", locationCode: PERU, languageCode: "es" }),
        );

        expect(result.coverage).toBe("basic");
        expect(sent.some((s) => s.path.includes("dataforseo_labs"))).toBe(false);
        const ideas = sent.find((s) => s.path.includes("keywords_for_keywords"))!;
        expect(ideas.body.location_code).toBe(PERU);
        const rows = result.seeds[0]!.rows;
        expect(rows[0]).toMatchObject({
          keyword: "hotel ads one",
          volume: 500,
          cpc: 1.2,
          competition: 0.55,
          difficulty: null,
          intent: null,
        });
        // A real 0 stays 0 and a missing CPC stays empty.
        expect(rows[1]).toMatchObject({ volume: 0, cpc: null, competition: null });
        expect(result.seeds[0]!.overview).toMatchObject({ volume: 10, difficulty: null, intent: null });
      });
    });

    it("reports a country whose coverage was never loaded as unknown, and searches it as basic", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await db.update(dataforseoLocations).set({ labsLanguageCodes: null }).where(eq(dataforseoLocations.locationCode, DE));

        const estimate = await research.estimateKeywordResearch(owner.id, project.cuid, search({ seeds: "x" }));
        const result = await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "x" }));

        expect(estimate.coverage).toBe("unknown");
        expect(result.coverage).toBe("unknown");
        expect(sent.some((s) => s.path.includes("dataforseo_labs"))).toBe(false);
        expect(sent.some((s) => s.path.includes("keywords_for_keywords"))).toBe(true);
        await expect(
          research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "a*b" })),
        ).rejects.toMatchObject({ statusCode: 422, data: { code: "wildcard_not_supported" } });
      });
    });

    it("reports a country the provider's list leaves out as basic", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await db.update(dataforseoLocations).set({ labsLanguageCodes: [] }).where(eq(dataforseoLocations.locationCode, DE));

        const estimate = await research.estimateKeywordResearch(owner.id, project.cuid, search({ seeds: "x" }));

        expect(estimate.coverage).toBe("basic");
      });
    });

    it("treats a language the provider does not cover as basic", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const estimate = await research.estimateKeywordResearch(owner.id, project.cuid, search({ seeds: "x", languageCode: "fr" }));
        expect(estimate.coverage).toBe("basic");
      });
    });
  });

  describe("city or region", () => {
    it("replaces volume, CPC and competition with local values and keeps difficulty and intent national", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        labsRows = (_p, k) => [`${k} one`, `${k} two`, `${k} three`, `${k} four`, `${k} five`];
        adsVolume = (keyword) =>
          keyword.endsWith("two")
            ? null
            : {
                keyword,
                search_volume: 7,
                cpc: 0.9,
                competition_index: 80,
                monthly_searches: [{ year: 2026, month: 2, search_volume: 7 }],
              };

        const result = await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "hotel", locationCode: JENA }),
        );

        const labs = sent.filter((s) => s.path.includes("dataforseo_labs"));
        expect(labs.every((s) => s.body.location_code === DE)).toBe(true);
        const local = sent.filter((s) => s.path.endsWith("/search_volume/live"));
        expect(local).toHaveLength(1);
        expect(local[0]!.body.location_code).toBe(JENA);

        expect(result.market).toMatchObject({
          locationCode: JENA,
          nationalLocationCode: DE,
          nationalLocationName: "Germany",
          isLocal: true,
        });
        const byKeyword = new Map(result.seeds[0]!.rows.map((r) => [r.keyword, r]));
        expect(byKeyword.get("hotel one")).toMatchObject({
          volume: 7,
          cpc: 0.9,
          competition: 0.8,
          difficulty: expect.any(Number),
          intent: "informational",
        });
        // No local value: empty, not the national number.
        expect(byKeyword.get("hotel two")).toMatchObject({
          volume: null,
          cpc: null,
          competition: null,
          monthlySearches: null,
          difficulty: expect.any(Number),
        });
        expect(result.seeds[0]!.overview).toMatchObject({ volume: 7 });
      });
    });

    it("prices the local volume calls into the estimate", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const estimate = await research.estimateKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "hotel", locationCode: JENA }),
        );
        // 2 lists of 75 + overview(1) + one Google Ads task for up to 151 keywords.
        expect(estimate.expectedUsd).toBeCloseTo(0.042 + 0.01212 + 0.09, 6);
        expect(estimate.assumptions.map((a) => a.key)).toContain("localVolume");
      });
    });

    it("shows empty local cells and says why when the local call fails", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        setDataForSeoTransport(async (request) => {
          if (new URL(request.url).pathname.endsWith("/search_volume/live")) {
            return { status: 200, json: { status_code: 50000, tasks: [{ status_code: 50000, status_message: "boom", cost: 0 }] } };
          }
          return transport(request);
        });

        const result = await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "hotel", locationCode: JENA }));

        expect(result.localVolumeError).toBeDefined();
        expect(result.seeds[0]!.rows.every((r) => r.volume === null)).toBe(true);
      });
    });
  });

  describe("tracked markers", () => {
    it("marks a keyword tracked on mobile only, in the same market", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        labsRows = (_p, k) => [`${k} one`, `${k} two`, `${k} three`, `${k} four`, `${k} five`];
        const mobile = await makeSerpKeyword({ keyword: "hotel one", normalizedKeyword: "hotel one", locationCode: DE, languageCode: "de", device: "mobile" });
        await makeTrackedKeyword({ projectId: project.id, serpKeywordId: mobile.id, keyword: "hotel one", normalizedKeyword: "hotel one" });
        const other = await makeSerpKeyword({ keyword: "hotel two", normalizedKeyword: "hotel two", locationCode: 2840, languageCode: "en" });
        await makeTrackedKeyword({ projectId: project.id, serpKeywordId: other.id, keyword: "hotel two", normalizedKeyword: "hotel two" });

        const result = await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "hotel" }));

        const byKeyword = new Map(result.seeds[0]!.rows.map((r) => [r.keyword, r.isTracked]));
        expect(byKeyword.get("hotel one")).toBe(true);
        expect(byKeyword.get("hotel two")).toBe(false);
      });
    });
  });

  describe("limits and errors", () => {
    it("refuses a maxCostUsd below the estimate's maxUsd and calls nothing", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await expect(
          research.runKeywordResearch(owner.id, project.cuid, search(), { maxCostUsd: 0.01 }),
        ).rejects.toMatchObject({ statusCode: 422, data: { code: "cost_above_max" } });
        expect(sent).toHaveLength(0);
        expect(await db.select().from(researchSearches)).toHaveLength(0);
      });
    });

    it("accepts the estimate's own maxUsd", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const estimate = await research.estimateKeywordResearch(owner.id, project.cuid, search());
        const result = await research.runKeywordResearch(owner.id, project.cuid, search(), { maxCostUsd: estimate.maxUsd });
        expect(result.seeds).toHaveLength(2);
      });
    });

    it("answers 402 spend_limit_reached for a project over its limit and calls nothing", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await db.insert(user).values({ id: "admin-1", name: "Admin", email: "admin@example.com", emailVerified: true, role: "admin" }).onConflictDoNothing();
        await setProjectSpendLimit("admin-1", project.cuid, 0.01);

        await expect(
          research.runKeywordResearch(owner.id, project.cuid, search()),
        ).rejects.toMatchObject({ statusCode: 402, data: { code: "spend_limit_reached" } });
        expect(sent).toHaveLength(0);
      });
    });

    it("refuses without credentials when something would be paid", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        process.env.DATAFORSEO_LOGIN = "";
        await expect(
          research.runKeywordResearch(owner.id, project.cuid, search()),
        ).rejects.toMatchObject({ statusCode: 503, data: { code: "provider_not_configured" } });
      });
    });

    it("lets one failing seed fail alone", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        setDataForSeoTransport(async (request) => {
          const body = JSON.parse(request.body ?? "[]")[0] as Record<string, unknown>;
          const keyword = (body.keyword ?? (body.keywords as string[])[0]) as string;
          if (keyword === "bad" && !request.url.includes("overview")) {
            return { status: 200, json: { status_code: 20000, tasks: [{ status_code: 40501, status_message: "invalid", cost: 0 }] } };
          }
          return transport(request);
        });

        const result = await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "good\nbad" }));

        expect(result.seeds[0]!.error).toBeUndefined();
        expect(result.seeds[0]!.rows.length).toBeGreaterThan(0);
        expect(result.seeds[1]!.error).toMatchObject({ code: "provider_failed" });
        expect(result.seeds[1]!.rows).toEqual([]);
      });
    });

    it("rejects 150/300/500 violations, sources and a sixth seed", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await expect(research.runKeywordResearch(owner.id, project.cuid, search({ limit: 200 }))).rejects.toMatchObject({ statusCode: 400, data: { code: "invalid_limit" } });
        await expect(research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "a,b,c,d,e,f" }))).rejects.toMatchObject({ statusCode: 400, data: { code: "too_many_seeds" } });
        await expect(research.runKeywordResearch(owner.id, project.cuid, search({ locationCode: 999 }))).rejects.toMatchObject({ statusCode: 400, data: { code: "unknown_location" } });
        expect(sent).toHaveLength(0);
      });
    });

    it("answers 404 on every function for a foreign project", async () => {
      await withCleanDb(async () => {
        const { project } = await setup();
        const stranger = await makeUser();
        const calls = [
          () => research.suggestSeeds(stranger.id, project.cuid),
          () => research.estimateKeywordResearch(stranger.id, project.cuid, search()),
          () => research.runKeywordResearch(stranger.id, project.cuid, search()),
          () => research.listResearchSearches(stranger.id, project.cuid),
          () => research.openResearchSearch(stranger.id, project.cuid, "x"),
          () => metrics.keepResearchMetrics(stranger.id, project.cuid, { searchCuid: "x", seed: "x", keywords: ["a"] }),
          () => exporter.exportKeywordResearch(stranger.id, project.cuid, { searchCuid: "x", seed: "x", format: "csv", locale: "en" }),
        ];
        for (const call of calls) {
          await expect(call()).rejects.toMatchObject({ statusCode: 404 });
        }
        expect(sent).toHaveLength(0);
      });
    });

    it("does not open another project's search", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const second = await makeProject({ userId: owner.id });
        const run = await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "x" }));

        await expect(research.openResearchSearch(owner.id, second.cuid, run.search.cuid)).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  });

  describe("history and reopening", () => {
    it("keeps 20 searches; the 21st removes the oldest", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const first = await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "seed 0", source: "phrase" }));
        for (let i = 1; i <= 20; i += 1) {
          await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: `seed ${i}`, source: "phrase" }));
        }

        const list = await research.listResearchSearches(owner.id, project.cuid);

        expect(list).toHaveLength(20);
        expect(list.map((s) => s.cuid)).not.toContain(first.search.cuid);
        expect(list[0]!.seeds).toEqual(["seed 20"]);
        expect(list[0]).toMatchObject({ locationCode: DE, languageCode: "de", limit: 150, source: "phrase", clickstream: false });
        expect(list[0]!.cachedUntil).not.toBeNull();
        expect(await db.select().from(researchSearches)).toHaveLength(20);
      });
    });

    it("reopens from the cache for free", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const run = await research.runKeywordResearch(owner.id, project.cuid, search());
        const calls = sent.length;
        const ledger = (await db.select().from(providerCostEntries)).length;

        const opened = await research.openResearchSearch(owner.id, project.cuid, run.search.cuid);

        expect(opened.expired).toBe(false);
        if (opened.expired) return;
        expect(sent).toHaveLength(calls);
        expect(opened.result.costUsd).toBe(0);
        expect(opened.result.seeds.every((s) => s.cached)).toBe(true);
        expect(opened.result.seeds.map((s) => s.rows.length)).toEqual(run.seeds.map((s) => s.rows.length));
        // A read leaves no ledger entry.
        expect(await db.select().from(providerCostEntries)).toHaveLength(ledger);
      });
    });

    it("offers the estimate and sends nothing once the answers are gone", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const run = await research.runKeywordResearch(owner.id, project.cuid, search());
        await db.delete(providerResponseCache);
        await clearRedis();
        const calls = sent.length;

        const opened = await research.openResearchSearch(owner.id, project.cuid, run.search.cuid);

        expect(opened.expired).toBe(true);
        if (!opened.expired) return;
        expect(opened.estimate.expectedUsd).toBeGreaterThan(0);
        expect(sent).toHaveLength(calls);
        const [list] = await research.listResearchSearches(owner.id, project.cuid);
        expect(list!.cachedUntil).not.toBeNull();
      });
    });

    it("lets maintenance expire old answers and then reports no cached-until", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const run = await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "x" }));
        await db.update(researchSearches).set({ params: { ...(await db.select().from(researchSearches))[0]!.params as object, cachedUntil: "2020-01-01T00:00:00.000Z" } });
        await runDailyMaintenance();
        const [item] = await research.listResearchSearches(owner.id, project.cuid);
        expect(item!.cuid).toBe(run.search.cuid);
        expect(item!.cachedUntil).toBeNull();
      });
    });

    it("works for a system actor too", async () => {
      await withCleanDb(async () => {
        const { project } = await setup();
        const result = await research.runKeywordResearch(asSystem("test"), project.cuid, search({ seeds: "x" }));
        expect(result.seeds).toHaveLength(1);
        const [history] = await db.select().from(researchSearches);
        expect(history!.userId).toBeNull();
      });
    });
  });

  describe("old results stay viewable", () => {
    const offline: DataForSeoTransport = async () => {
      throw new DataForSeoTransportError("connection", "offline", null, "/");
    };

    it("reopens a search after its cache time with all rows, stale, without a call", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const run = await research.runKeywordResearch(owner.id, project.cuid, search());
        expect(run.seeds.map((s) => s.stale)).toEqual([false, false]);
        await ageAnswers();
        const [oldest] = await storedFetchTimes();
        const calls = sent.length;

        const opened = await research.openResearchSearch(owner.id, project.cuid, run.search.cuid);

        expect(opened.expired).toBe(false);
        if (opened.expired) return;
        expect(sent).toHaveLength(calls);
        expect(opened.missing).toBeNull();
        expect(opened.result.costUsd).toBe(0);
        expect(opened.result.seeds.map((s) => s.stale)).toEqual([true, true]);
        expect(opened.result.seeds.map((s) => s.rows.length)).toEqual(run.seeds.map((s) => s.rows.length));
        expect(opened.result.seeds[0]!.fetchedAt! >= oldest!).toBe(true);
        expect(Date.parse(opened.result.seeds[0]!.fetchedAt!)).toBeLessThan(Date.now() - 2 * 86_400_000);
        const [list] = await research.listResearchSearches(owner.id, project.cuid);
        expect(list).toMatchObject({ viewable: true, cachedUntil: expect.any(String) });
      });
    });

    it("prices and pays a new identical search again, and then reopens it fresh", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const run = await research.runKeywordResearch(owner.id, project.cuid, search());
        const first = sent.length;
        await ageAnswers();

        const estimate = await research.estimateKeywordResearch(owner.id, project.cuid, search());
        expect(estimate.expectedUsd).toBeGreaterThan(0);
        expect(estimate.seeds.map((s) => s.cached)).toEqual([false, false]);
        const again = await research.runKeywordResearch(owner.id, project.cuid, search());

        expect(sent).toHaveLength(first * 2);
        expect(again.costUsd).toBeGreaterThan(0);
        expect(again.seeds.map((s) => s.cached)).toEqual([false, false]);
        const opened = await research.openResearchSearch(owner.id, project.cuid, run.search.cuid);
        if (opened.expired) throw new Error("expected a result");
        expect(opened.result.seeds.map((s) => s.stale)).toEqual([false, false]);
      });
    });

    it("keeps the old result readable when the refresh fails", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const run = await research.runKeywordResearch(owner.id, project.cuid, search());
        await ageAnswers();
        setDataForSeoTransport(offline);

        await expect(research.runKeywordResearch(owner.id, project.cuid, search())).rejects.toThrow();

        const opened = await research.openResearchSearch(owner.id, project.cuid, run.search.cuid);
        if (opened.expired) throw new Error("expected a result");
        expect(opened.result.seeds.map((s) => s.stale)).toEqual([true, true]);
        expect(opened.result.seeds.map((s) => s.rows.length)).toEqual(run.seeds.map((s) => s.rows.length));
      });
    });

    it("keeps the old local volumes readable when one seed of a city search fails to refresh", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const city = search({ locationCode: JENA });
        const run = await research.runKeywordResearch(owner.id, project.cuid, city);
        const volumes = run.seeds.map((s) => s.rows.map((r) => r.volume));
        await ageAnswers();
        const working = transport;
        setDataForSeoTransport(async (request) => {
          if (request.body?.includes('"keyword":"hochzeit deko"')) return offline(request);
          return working(request);
        });

        await research.runKeywordResearch(owner.id, project.cuid, city);

        const opened = await research.openResearchSearch(owner.id, project.cuid, run.search.cuid);
        if (opened.expired) throw new Error("expected a result");
        expect(opened.missing).toBeNull();
        expect(opened.result.seeds.map((s) => s.rows.map((r) => r.volume))).toEqual(volumes);
        expect(opened.result.seeds.map((s) => s.stale)).toEqual([true, false]);
      });
    });

    it("never answers an estimate or a run with an expired answer", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await research.runKeywordResearch(owner.id, project.cuid, search());
        await ageAnswers();

        const estimate = await research.estimateKeywordResearch(owner.id, project.cuid, search());
        expect(estimate.maxUsd).toBeGreaterThan(0);
        expect(estimate.assumptions).not.toContainEqual({ key: "cached" });
        await expect(
          research.runKeywordResearch(owner.id, project.cuid, search(), { maxCostUsd: 0 }),
        ).rejects.toMatchObject({ statusCode: 422, data: { code: "cost_above_max" } });
      });
    });

    it("exports an old result with the date of its data", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const run = await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "x" }));
        await ageAnswers();
        const [fetchedAt] = await storedFetchTimes();
        const calls = sent.length;

        const file = await exporter.exportKeywordResearch(owner.id, project.cuid, {
          searchCuid: run.search.cuid,
          seed: "x",
          format: "csv",
          locale: "en",
        });

        expect(sent).toHaveLength(calls);
        expect(file.rows).toBeGreaterThan(0);
        expect(file.fileName).toContain(`-${fetchedAt!.slice(0, 10)}.csv`);
      });
    });

    it("keeps metrics with their measuring date and never over newer ones", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const run = await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "x" }));
        await ageAnswers();
        const keep = (keywords: string[]) =>
          metrics.keepResearchMetrics(owner.id, project.cuid, { searchCuid: run.search.cuid, seed: "x", keywords });

        expect(await keep(["x idea0"])).toEqual({ written: 1, withoutMetrics: 0 });
        const [old] = await db.select().from(projectKeywordMetrics);
        expect(old!.fetchedAt.getTime()).toBeLessThan(Date.now() - 2 * 86_400_000);

        const newer = new Date();
        await db.update(projectKeywordMetrics).set({ volume: 7, fetchedAt: newer });
        await keep(["x idea0"]);

        const [kept] = await db.select().from(projectKeywordMetrics);
        expect(kept).toMatchObject({ volume: 7, fetchedAt: newer });
      });
    });

    it("cannot be reopened through another project", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const second = await makeProject({ userId: owner.id });
        const run = await research.runKeywordResearch(owner.id, project.cuid, search());
        await ageAnswers();

        await expect(
          research.openResearchSearch(owner.id, second.cuid, run.search.cuid),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  });

  describe("suggested seeds", () => {
    it("takes queries at 4-6 or 11-20 with 10 impressions from the last 28 days", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const property = await makeGscProperty({ projectId: project.id });
        await makeDaily({ propertyId: property.id, date: "2026-12-01", impressions: 1 });
        const q = (query: string, position: number, impressions: number, date = "2026-12-01") =>
          makeDailyQuery({ propertyId: property.id, date, query, position, impressions });
        await q("in band four", 4, 100);
        await q("in band six", 6, 300);
        await q("in band eleven", 11, 200);
        await q("in band twenty", 20, 50);
        await q("page one top", 2, 900);
        await q("between bands", 8, 900);
        await q("too deep", 25, 900);
        await q("too few impressions", 5, 9);
        await q("outside window", 5, 5000, "2026-10-01");

        const seeds = await research.suggestSeeds(owner.id, project.cuid);

        expect(seeds).toEqual([
          { keyword: "in band six", source: "gsc" },
          { keyword: "in band eleven", source: "gsc" },
          { keyword: "in band four", source: "gsc" },
          { keyword: "in band twenty", source: "gsc" },
        ]);
      });
    });

    it("is empty without Search Console and without context", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        expect(await research.suggestSeeds(owner.id, project.cuid)).toEqual([]);
      });
    });
  });

  describe("kept metrics", () => {
    it("writes the numbers of the cached result for the keywords a project keeps", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const run = await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "hotel", locationCode: JENA }));
        const calls = sent.length;

        const kept = await metrics.keepResearchMetrics(owner.id, project.cuid, {
          searchCuid: run.search.cuid,
          seed: "Hotel",
          keywords: ["hotel idea0", "HOTEL", "not in result"],
        });

        expect(sent).toHaveLength(calls);
        expect(kept).toEqual({ written: 2, withoutMetrics: 1 });
        const rows = await db.select().from(projectKeywordMetrics);
        expect(rows).toHaveLength(2);
        const row = rows.find((r) => r.normalizedKeyword === "hotel idea0")!;
        expect(row).toMatchObject({
          projectId: project.id,
          locationCode: JENA,
          languageCode: "de",
          nationalLocationCode: DE,
          volume: 10,
          cpc: 0.5,
          competition: 0.2,
          difficulty: 30,
          intent: "informational",
          intentSource: "provider",
          clickstream: false,
        });
      });
    });

    it("replaces earlier metrics and writes nothing for an expired result", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const run = await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "x" }));
        await metrics.keepResearchMetrics(owner.id, project.cuid, { searchCuid: run.search.cuid, seed: "x", keywords: ["x idea0"] });
        await db.update(projectKeywordMetrics).set({ volume: 1 });
        await metrics.keepResearchMetrics(owner.id, project.cuid, { searchCuid: run.search.cuid, seed: "x", keywords: ["x idea0"] });
        expect((await db.select().from(projectKeywordMetrics))[0]!.volume).toBe(1000);

        await db.delete(providerResponseCache);
        await clearRedis();
        const kept = await metrics.keepResearchMetrics(owner.id, project.cuid, { searchCuid: run.search.cuid, seed: "x", keywords: ["x idea1"] });
        expect(kept).toEqual({ written: 0, withoutMetrics: 1 });
      });
    });

    it("is project scoped: another project's metrics are not touched", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const second = await makeProject({ userId: owner.id });
        const run = await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "x" }));
        await expect(
          metrics.keepResearchMetrics(owner.id, second.cuid, { searchCuid: run.search.cuid, seed: "x", keywords: ["x idea0"] }),
        ).rejects.toMatchObject({ statusCode: 404 });
        expect(await db.select().from(projectKeywordMetrics)).toHaveLength(0);
      });
    });
  });

  describe("export", () => {
    it("exports the filtered, sorted table from the cache and never pays", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const run = await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "x" }));
        const calls = sent.length;

        const file = await exporter.exportKeywordResearch(owner.id, project.cuid, {
          searchCuid: run.search.cuid,
          seed: "x",
          format: "csv",
          locale: "en",
          filter: { q: "idea1" },
          sort: "volume",
          direction: "asc",
        });

        expect(sent).toHaveLength(calls);
        expect(file.fileName).toMatch(/-keyword-research-\d{4}-\d{2}-\d{2}\.csv$/);
        const lines = file.body.replace("﻿", "").trim().split("\r\n");
        expect(lines[0]).toBe("Keyword,Volume,CPC,Competition,Difficulty,Intent");
        expect(lines.slice(1).map((l) => l.split(",")[0])).toEqual(["x idea11", "x idea10", "x idea1"]);
        expect(file.rows).toBe(3);
      });
    });

    it("answers 409 result_expired once the result is gone", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const run = await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "x" }));
        await db.delete(providerResponseCache);
        await clearRedis();
        const calls = sent.length;

        await expect(
          exporter.exportKeywordResearch(owner.id, project.cuid, { searchCuid: run.search.cuid, seed: "x", format: "csv", locale: "de" }),
        ).rejects.toMatchObject({ statusCode: 409, data: { code: "result_expired" } });
        expect(sent).toHaveLength(calls);
      });
    });
  });

  // ---------------------------------------------------------------------
  // Review findings (Opus review of 262b72f)
  // ---------------------------------------------------------------------

  describe("review 1: clickstream volumes", () => {
    it("shows the clickstream-normalised volume, marks only those rows, and keeps it", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        noClickstream = (keyword) => keyword === "x idea1";

        const run = await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "x", source: "phrase", clickstream: true }),
        );

        const byKeyword = new Map(run.seeds[0]!.rows.map((r) => [r.keyword, r]));
        // keyword_info says 1000, the normalised object 600.
        expect(byKeyword.get("x idea0")).toMatchObject({ volume: 600, clickstream: true });
        expect(byKeyword.get("x idea0")!.monthlySearches).toEqual([
          { year: 2026, month: 1, searchVolume: 540 },
        ]);
        // No clickstream for this keyword: the plain value, not marked.
        expect(byKeyword.get("x idea1")).toMatchObject({ volume: 990, clickstream: false });
        expect(run.seeds[0]!.overview).toMatchObject({ volume: 600, clickstream: true });

        await metrics.keepResearchMetrics(owner.id, project.cuid, {
          searchCuid: run.search.cuid,
          seed: "x",
          keywords: ["x idea0", "x idea1"],
        });
        const kept = new Map(
          (await db.select().from(projectKeywordMetrics)).map((r) => [r.normalizedKeyword, r]),
        );
        expect(kept.get("x idea0")).toMatchObject({ volume: 600, clickstream: true });
        expect(kept.get("x idea1")).toMatchObject({ volume: 990, clickstream: false });
      });
    });
  });

  describe("review 2: keywords the provider refuses", () => {
    it("leaves refused keywords out of the local volume batch, so the others still get their values", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        labsRows = (_p, k) => [`${k} one`, `${k} 💒`, `${k}, two`, `${k} three`];

        const result = await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "hotel", locationCode: JENA, source: "phrase" }),
        );

        const volume = sent.filter((s) => s.path.endsWith("/search_volume/live"));
        expect(volume).toHaveLength(1);
        expect(volume[0]!.body.keywords).toEqual(["hotel", "hotel one", "hotel three"]);
        expect(result.localVolumeError).toBeUndefined();
        const byKeyword = new Map(result.seeds[0]!.rows.map((r) => [r.keyword, r]));
        expect(byKeyword.get("hotel one")).toMatchObject({ volume: 10 });
        // Refused: an empty cell, not a paid call that had to fail.
        expect(byKeyword.get("hotel 💒")).toMatchObject({ volume: null, cpc: null });
        expect(byKeyword.get("hotel, two")).toMatchObject({ volume: null, cpc: null });
      });
    });

    it("does not call Google Ads for a seed it refuses, and prices nothing for it", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const input = search({ seeds: "hotel!\nhotel jena", locationCode: PERU, languageCode: "es" });

        const estimate = await research.estimateKeywordResearch(owner.id, project.cuid, input);
        const result = await research.runKeywordResearch(owner.id, project.cuid, input);

        // Ideas for "hotel jena" and the overview of it: two tasks, none for "hotel!".
        expect(estimate.expectedUsd).toBeCloseTo(0.18, 6);
        expect(sent.every((s) => !JSON.stringify(s.body).includes("hotel!"))).toBe(true);
        expect(result.seeds[0]!.error).toMatchObject({ code: "keyword_not_supported" });
        expect(result.seeds[1]!.error).toBeUndefined();
        expect(result.seeds[1]!.rows.length).toBeGreaterThan(0);
        expect(result.costUsd).toBeCloseTo(0.18, 6);
      });
    });

    it("leaves a keyword over 80 characters out of the overview", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const long = `${"word ".repeat(20)}end`;

        const result = await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: `hotel\n${long}`, source: "phrase" }),
        );

        const overview = sent.find((s) => s.path.endsWith("/keyword_overview/live"))!;
        expect(overview.body.keywords).toEqual(["hotel"]);
        expect(result.overviewError).toBeUndefined();
        expect(result.seeds[0]!.overview).not.toBeNull();
        expect(result.seeds[1]!.overview).toBeNull();
      });
    });
  });

  describe("review 3: a partial failure leaves the paid seeds usable", () => {
    /** The ideas call of one seed fails without a bill. */
    const failIdeasOf = (seed: string) =>
      setDataForSeoTransport(async (request) => {
        const body = JSON.parse(request.body ?? "[]")[0] as Record<string, unknown>;
        if (request.url.includes("keyword_ideas") && (body.keywords as string[])[0] === seed) {
          return { status: 200, json: { status_code: 20000, tasks: [{ status_code: 50000, status_message: "boom", cost: 0 }] } };
        }
        return transport(request);
      });

    /** Both list calls of one seed fail without a bill. */
    const failListsOf = (seed: string) =>
      setDataForSeoTransport(async (request) => {
        const body = JSON.parse(request.body ?? "[]")[0] as Record<string, unknown>;
        const keyword = body.keyword ?? (body.keywords as string[])[0];
        if (/keyword_(ideas|suggestions)/.test(request.url) && keyword === seed) {
          return { status: 200, json: { status_code: 20000, tasks: [{ status_code: 50000, status_message: "boom", cost: 0 }] } };
        }
        return transport(request);
      });

    it("opens a seed with only some stored answers as partial, with its rows", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        failIdeasOf("seed a");
        const run = await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "seed a" }));
        expect(run.seeds[0]!.notice).toBe("partial");
        await ageAnswers();
        const calls = sent.length;

        const [listed] = await research.listResearchSearches(owner.id, project.cuid);
        const [generic] = await history.listSearches(owner.id, project.cuid, "keyword_ideas");
        const opened = await research.openResearchSearch(owner.id, project.cuid, run.search.cuid);

        expect(listed!.viewable).toBe(true);
        expect(generic!.viewable).toBe(true);
        if (opened.expired) throw new Error("expected a result");
        expect(opened.result.seeds).toHaveLength(1);
        expect(opened.result.seeds[0]).toMatchObject({ seed: "seed a", notice: "partial", stale: true });
        expect(opened.result.seeds[0]!.rows).toEqual(run.seeds[0]!.rows);
        expect(opened.missing).toMatchObject({ seeds: [], partial: ["seed a"], localVolumes: [] });
        expect(opened.missing!.estimate.expectedUsd).toBeGreaterThan(0);
        const file = await exporter.exportKeywordResearch(owner.id, project.cuid, {
          searchCuid: run.search.cuid,
          seed: "seed a",
          format: "csv",
          locale: "en",
        });
        expect(file.rows).toBe(run.seeds[0]!.rows.length);
        expect(sent).toHaveLength(calls);
      });
    });

    it("is not viewable when only the overview of a search is stored", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        failListsOf("seed a");
        // The overview answered and was paid for, so the search is recorded.
        await expect(
          research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "seed a" })),
        ).rejects.toThrow();

        const [listed] = await research.listResearchSearches(owner.id, project.cuid);
        const [generic] = await history.listSearches(owner.id, project.cuid, "keyword_ideas");
        const opened = await research.openResearchSearch(owner.id, project.cuid, listed!.cuid);

        expect(opened.expired).toBe(true);
        expect(listed!.viewable).toBe(false);
        expect(generic!.viewable).toBe(false);
      });
    });

    it("reopens, exports and keeps the seeds that answered, and lists what is missing", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        failListsOf("seed b");
        const run = await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "seed a\nseed b" }));
        expect(run.seeds[1]!.error).toBeDefined();
        const calls = sent.length;

        const opened = await research.openResearchSearch(owner.id, project.cuid, run.search.cuid);

        expect(opened.expired).toBe(false);
        if (opened.expired) return;
        expect(opened.result.seeds.map((s) => s.seed)).toEqual(["seed a"]);
        expect(opened.missing?.seeds).toEqual(["seed b"]);
        expect(opened.missing?.estimate.expectedUsd).toBeGreaterThan(0);

        const file = await exporter.exportKeywordResearch(owner.id, project.cuid, {
          searchCuid: run.search.cuid,
          seed: "seed a",
          format: "csv",
          locale: "en",
        });
        expect(file.rows).toBeGreaterThan(0);
        const kept = await metrics.keepResearchMetrics(owner.id, project.cuid, {
          searchCuid: run.search.cuid,
          seed: "seed a",
          keywords: ["seed a idea0"],
        });
        expect(kept.written).toBe(1);
        // The seed that failed has nothing to export.
        await expect(
          exporter.exportKeywordResearch(owner.id, project.cuid, {
            searchCuid: run.search.cuid,
            seed: "seed b",
            format: "csv",
            locale: "en",
          }),
        ).rejects.toMatchObject({ statusCode: 409, data: { code: "result_expired" } });
        expect(sent).toHaveLength(calls);
      });
    });

    it("says honestly which seeds are incomplete and when the cache ends", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        failIdeasOf("seed b");
        await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "seed a\nseed b" }));

        const [item] = await research.listResearchSearches(owner.id, project.cuid);

        expect(item!.incompleteSeeds).toEqual(["seed b"]);
        expect(item!.cachedUntil).not.toBeNull();
      });
    });

    it("keeps a search whose every seed failed from claiming a cache date", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        setDataForSeoTransport(async (request) =>
          request.url.includes("keyword_overview")
            ? transport(request)
            : { status: 200, json: { status_code: 20000, cost: 0.012, tasks: [{ status_code: 40501, status_message: "no", cost: 0.012 }] } },
        );

        await expect(
          research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "a", source: "phrase" })),
        ).rejects.toMatchObject({ statusCode: 502 });

        const [item] = await research.listResearchSearches(owner.id, project.cuid);
        expect(item!.incompleteSeeds).toEqual(["a"]);
        expect(item!.cachedUntil).toBeNull();
      });
    });
  });

  describe("review 4: a failed run stops buying", () => {
    it("adds no related call when one of the two sources failed", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        labsRows = () => ["only one"];
        setDataForSeoTransport(async (request) =>
          request.url.includes("keyword_ideas")
            ? { status: 200, json: { status_code: 20000, tasks: [{ status_code: 50000, status_message: "boom", cost: 0 }] } }
            : transport(request),
        );

        const result = await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "thin" }));

        // Suggestions answered with 1 row (< 5), ideas failed: no related call.
        expect(sent.some((s) => s.path.includes("related_keywords"))).toBe(false);
        expect(result.seeds[0]!.rows).toHaveLength(1);
        expect(result.seeds[0]!.notice).toBe("partial");
      });
    });

    it("buys no local volumes for a seed that has no rows or failed", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        setDataForSeoTransport(async (request) => {
          const body = JSON.parse(request.body ?? "[]")[0] as Record<string, unknown>;
          if (request.url.includes("keyword_suggestions") && body.keyword === "bad") {
            return { status: 200, json: { status_code: 20000, tasks: [{ status_code: 50000, status_message: "boom", cost: 0 }] } };
          }
          return transport(request);
        });

        const result = await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "bad\ngood", locationCode: JENA, source: "phrase" }),
        );

        const local = sent.filter((s) => s.path.endsWith("/search_volume/live"));
        expect(local).toHaveLength(1);
        expect(local[0]!.body.keywords).toContain("good one".replace("one", "idea0"));
        expect(result.seeds[0]!.error).toBeDefined();
        expect(result.seeds[0]!.rows).toEqual([]);
      });
    });

    it("buys no local volumes while part of a seed failed, and shows empty local cells", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        setDataForSeoTransport(async (request) =>
          request.url.includes("keyword_ideas")
            ? { status: 200, json: { status_code: 20000, tasks: [{ status_code: 50000, status_message: "boom", cost: 0 }] } }
            : transport(request),
        );

        const result = await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "partial", locationCode: JENA }),
        );

        // The rows are not final: a local call now would be paid again after the retry.
        expect(sent.some((s) => s.path.endsWith("/search_volume/live"))).toBe(false);
        expect(result.localVolumeError).toMatchObject({ code: "local_volume_skipped" });
        expect(result.seeds[0]!.rows.length).toBeGreaterThan(0);
        expect(result.seeds[0]!.rows.every((r) => r.volume === null && r.difficulty !== null)).toBe(true);
      });
    });

    it("records a run whose seeds all failed with what was billed, and still raises the error", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        setDataForSeoTransport(async (request) =>
          request.url.includes("keyword_overview")
            ? transport(request)
            : { status: 200, json: { status_code: 20000, cost: 0.012, tasks: [{ status_code: 40501, status_message: "no", cost: 0.012 }] } },
        );

        await expect(
          research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "a", source: "phrase" })),
        ).rejects.toMatchObject({ statusCode: 502 });

        const [history] = await db.select().from(researchSearches);
        expect(history).toBeDefined();
        // The failed list call (0.012 billed) and the overview that answered.
        expect(Number(history!.costUsd)).toBeCloseTo(0.012 + 0.01212, 6);
      });
    });

    it("leaves no history row when a failed run paid nothing", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        setDataForSeoTransport(async (request) =>
          request.url.includes("keyword_overview")
            ? { status: 200, json: { status_code: 20000, tasks: [{ status_code: 50000, status_message: "boom", cost: 0 }] } }
            : { status: 200, json: { status_code: 20000, tasks: [{ status_code: 50000, status_message: "boom", cost: 0 }] } },
        );
        await expect(
          research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "a", source: "phrase" })),
        ).rejects.toMatchObject({ statusCode: 502 });
        expect(await db.select().from(researchSearches)).toHaveLength(0);
      });
    });
  });

  describe("review 5: coverage nobody loaded is unknown", () => {
    it("fills the coverage of rows that existed before the migration from the published list", async () => {
      await withCleanDb(async () => {
        await db.insert(dataforseoLocations).values([
          { locationCode: 2276, locationName: "Germany", countryIsoCode: "DE", locationType: "Country", defaultLanguageCode: "de" },
          { locationCode: 2192, locationName: "Cuba", countryIsoCode: "CU", locationType: "Country", defaultLanguageCode: "es" },
          { locationCode: 2158, locationName: "Taiwan", countryIsoCode: "TW", locationType: "Country", defaultLanguageCode: "zh-TW" },
        ]);
        const sqlText = readFileSync(
          new URL("../../../db/migrations/postgres/0081_dataforseo_locations_labs_languages.sql", import.meta.url),
          "utf8",
        );
        // The ALTER already ran with the test migrations; run the two data statements.
        const statements = sqlText
          .split("--> statement-breakpoint")
          .map((part) => part.trim())
          .filter((part) => part.startsWith("--") || part.startsWith("UPDATE"))
          .map((part) => part.replace(/^--.*$/gm, "").trim())
          .filter((part) => part.startsWith("UPDATE"));
        expect(statements).toHaveLength(2);
        for (const statement of statements) await db.execute(sql.raw(statement));

        const rows = new Map(
          (await db.select().from(dataforseoLocations)).map((r) => [r.locationCode, r.labsLanguageCodes]),
        );
        expect(rows.get(2276)).toEqual(["de"]);
        expect(rows.get(2158)).toEqual(["zh-TW"]);
        // Known not to be covered: an empty list, not NULL.
        expect(rows.get(2192)).toEqual([]);
      });
    });
  });

  describe("review 6: one budget for the whole run", () => {
    it("refuses the calls that no longer fit once earlier calls cost more than estimated", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        setDataForSeoTransport(async (request) => {
          const answer = await transport(request);
          // Every Labs call bills twenty times its price.
          if (request.url.includes("dataforseo_labs")) {
            const json = answer.json as { cost: number; tasks: { cost: number }[] };
            return { ...answer, json: { ...json, cost: json.cost * 20, tasks: json.tasks.map((t) => ({ ...t, cost: t.cost * 20 })) } };
          }
          return answer;
        });
        const input = search({ seeds: "hotel", locationCode: JENA, source: "phrase" });
        const estimate = await research.estimateKeywordResearch(owner.id, project.cuid, input);

        const result = await research.runKeywordResearch(owner.id, project.cuid, input, {
          maxCostUsd: estimate.maxUsd,
        });

        // The local call (0.09) no longer fits the budget the Labs calls used up.
        expect(sent.some((s) => s.path.endsWith("/search_volume/live"))).toBe(false);
        expect(result.localVolumeError).toMatchObject({ code: "cost_above_max" });
      });
    });
  });

  describe("review 7: ideas keep the provider's relevance order", () => {
    it("asks for ideas without a volume sort, and keeps the Google Ads fallback in the provider's order", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "hotel" }));
        const ideas = sent.find((s) => s.path.endsWith("/keyword_ideas/live"))!;
        const suggestions = sent.find((s) => s.path.endsWith("/keyword_suggestions/live"))!;
        expect(ideas.body.order_by).toBeUndefined();
        expect(suggestions.body.order_by).toEqual(["keyword_info.search_volume,desc"]);

        adsIdeasRows = () => [
          { keyword: "least wanted", search_volume: 5, cpc: 1, competition_index: 10 },
          { keyword: "most wanted", search_volume: 9000, cpc: 1, competition_index: 10 },
          { keyword: "middle", search_volume: 300, cpc: 1, competition_index: 10 },
        ];
        const basic = await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "tienda", locationCode: PERU, languageCode: "es" }),
        );
        const adsBody = sent.find((s) => s.path.endsWith("/keywords_for_keywords/live"))!.body;
        expect(adsBody.sort_by).toBeUndefined();
        expect(basic.seeds[0]!.rows.map((r) => r.keyword)).toEqual(["least wanted", "most wanted", "middle"]);
      });
    });
  });

  describe("review 8: kept metrics", () => {
    it("never replaces newer metrics by older ones", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const run = await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "x", source: "phrase" }));
        await metrics.keepResearchMetrics(owner.id, project.cuid, { searchCuid: run.search.cuid, seed: "x", keywords: ["x idea0"] });
        // A fetch from the future is on file: a keep of the older cached answer must not roll it back.
        await db.update(projectKeywordMetrics).set({ volume: 4242, fetchedAt: new Date(Date.now() + 3_600_000) });

        await metrics.keepResearchMetrics(owner.id, project.cuid, { searchCuid: run.search.cuid, seed: "x", keywords: ["x idea0"] });

        expect((await db.select().from(projectKeywordMetrics))[0]!.volume).toBe(4242);
      });
    });

    it("does not let a basic result wipe a stored difficulty and intent", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const full = await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "x", source: "phrase" }));
        await metrics.keepResearchMetrics(owner.id, project.cuid, { searchCuid: full.search.cuid, seed: "x", keywords: ["x idea0"] });
        const before = (await db.select().from(projectKeywordMetrics))[0]!;
        expect(before).toMatchObject({ difficulty: 30, intent: "informational" });

        // The same market is now only covered by the Google Ads fallback.
        await db.update(dataforseoLocations).set({ labsLanguageCodes: [] }).where(eq(dataforseoLocations.locationCode, DE));
        adsIdeasRows = () => [{ keyword: "x idea0", search_volume: 77, cpc: 2, competition_index: 50 }];
        await new Promise((resolve) => setTimeout(resolve, 5));
        const basic = await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "x", source: "phrase" }));
        expect(basic.coverage).toBe("basic");
        await metrics.keepResearchMetrics(owner.id, project.cuid, { searchCuid: basic.search.cuid, seed: "x", keywords: ["x idea0"] });

        const after = (await db.select().from(projectKeywordMetrics))[0]!;
        expect(after).toMatchObject({ volume: 77, difficulty: 30, intent: "informational", intentSource: "provider" });
      });
    });
  });

  describe("review 9: batch calls", () => {
    const ctx = (owner: string, cuid: string) => ({ actor: owner, projectCuid: cuid, feature: "keyword_research" as const });

    it("throws above the limit instead of cutting the list quietly", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const many = Array.from({ length: 701 }, (_, i) => `keyword ${i}`);
        await expect(
          fetchKeywordOverview(ctx(owner.id, project.cuid), { keywords: many, locationCode: DE, languageCode: "de" }),
        ).rejects.toMatchObject({ statusCode: 400, data: { code: "too_many_keywords" } });
        const tooMany = Array.from({ length: 1001 }, (_, i) => `keyword ${i}`);
        await expect(
          fetchAdsSearchVolume(ctx(owner.id, project.cuid), { keywords: tooMany, locationCode: DE, languageCode: "de" }),
        ).rejects.toMatchObject({ statusCode: 400, data: { code: "too_many_keywords" } });
        expect(sent).toHaveLength(0);
      });
    });

    it("sends nothing and costs nothing for an empty or fully refused list", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        // The overview refuses over 80 characters or 10 words; Google Ads also refuses symbols.
        for (const keywords of [[], ["", "  "], [`${"a ".repeat(50)}z`]]) {
          const overview = await fetchKeywordOverview(ctx(owner.id, project.cuid), { keywords, locationCode: DE, languageCode: "de" });
          expect(overview.data.rows).toEqual([]);
          expect(overview.costUsd).toBe(0);
        }
        for (const keywords of [[], ["", "  "], ["💒 hochzeit"], ["a, b"], [`${"a ".repeat(50)}z`]]) {
          const ads = await fetchAdsSearchVolume(ctx(owner.id, project.cuid), { keywords, locationCode: DE, languageCode: "de" });
          expect(ads.data).toEqual([]);
          expect(ads.costUsd).toBe(0);
        }
        expect(sent).toHaveLength(0);
        expect(await db.select().from(providerCostEntries)).toHaveLength(0);
        const estimate = await fetchAdsSearchVolume.estimate(ctx(owner.id, project.cuid), { keywords: [], locationCode: DE, languageCode: "de" });
        expect(estimate.maxUsd).toBe(0);
      });
    });
  });

  describe("review 10: language codes keep their case", () => {
    it("sends, stores and compares zh-TW as the provider spells it", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await db.insert(dataforseoLocations).values({
          locationCode: 2158,
          locationName: "Taiwan",
          countryIsoCode: "TW",
          // The provider's research list calls Taiwan a region.
          locationType: "Region",
          defaultLanguageCode: "zh-TW",
          labsLanguageCodes: ["zh-TW"],
        });
        const tracked = await makeSerpKeyword({ keyword: "x idea0", normalizedKeyword: "x idea0", locationCode: 2158, languageCode: "zh-TW" });
        await makeTrackedKeyword({ projectId: project.id, serpKeywordId: tracked.id, keyword: "x idea0", normalizedKeyword: "x idea0" });

        const result = await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "x", locationCode: 2158, languageCode: "zh-tw", source: "phrase" }),
        );

        expect(result.coverage).toBe("full");
        expect(result.market).toMatchObject({ languageCode: "zh-TW", isLocal: false });
        expect(sent.every((s) => s.body.language_code === "zh-TW")).toBe(true);
        // A region the provider lists itself is not a city: no local volume call.
        expect(sent.some((s) => s.path.endsWith("/search_volume/live"))).toBe(false);
        expect(result.seeds[0]!.rows.find((r) => r.keyword === "x idea0")!.isTracked).toBe(true);
        const [history] = await db.select().from(researchSearches);
        expect((history!.params as { languageCode: string }).languageCode).toBe("zh-TW");
        const [cached] = await db.select().from(providerResponseCache).limit(1);
        expect(JSON.stringify(cached!.params)).toContain("zh-TW");
      });
    });
  });

  describe("review 11: the basic fallback merges like every other source", () => {
    it("leaves out the seed and duplicates", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        adsIdeasRows = () => [
          { keyword: "Tienda", search_volume: 1, cpc: 1, competition_index: 10 },
          { keyword: "tienda online", search_volume: 5, cpc: 1, competition_index: 10 },
          { keyword: "Tienda  Online", search_volume: 6, cpc: 1, competition_index: 10 },
          { keyword: "otra", search_volume: 3, cpc: 1, competition_index: 10 },
        ];

        const result = await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "tienda", locationCode: PERU, languageCode: "es" }),
        );

        expect(result.seeds[0]!.rows.map((r) => r.keyword)).toEqual(["tienda online", "otra"]);
      });
    });
  });

  describe("review 12: billed failures and retries", () => {
    it("adds a billed failure to the shown and stored cost", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        setDataForSeoTransport(async (request) => {
          const body = JSON.parse(request.body ?? "[]")[0] as Record<string, unknown>;
          if (request.url.includes("keyword_ideas") && (body.keywords as string[])[0] === "b") {
            return { status: 200, json: { status_code: 20000, cost: 0.012, tasks: [{ status_code: 40501, status_message: "no", cost: 0.012 }] } };
          }
          return transport(request);
        });

        const result = await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "a\nb", source: "ideas" }));

        const answered = 0.012 + 0.00012 * 12;
        expect(result.seeds[1]!.error).toBeDefined();
        expect(result.seeds[1]!.costUsd).toBeCloseTo(0.012, 6);
        expect(result.costUsd).toBeCloseTo(answered + 0.012 + 0.012 + 0.00012 * 2, 6);
        const [history] = await db.select().from(researchSearches);
        expect(Number(history!.costUsd)).toBeCloseTo(result.costUsd, 6);
      });
    });

    it("adds the retry to the history row's cost and buys nothing twice, local volumes included", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        let failB = true;
        setDataForSeoTransport(async (request) => {
          const body = JSON.parse(request.body ?? "[]")[0] as Record<string, unknown>;
          if (failB && request.url.includes("keyword_suggestions") && body.keyword === "b") {
            return { status: 200, json: { status_code: 20000, tasks: [{ status_code: 50000, status_message: "boom", cost: 0 }] } };
          }
          return transport(request);
        });
        const input = search({ seeds: "a\nb", locationCode: JENA, source: "phrase" });

        const first = await research.runKeywordResearch(owner.id, project.cuid, input);
        const localAfterFirst = sent.filter((s) => s.path.endsWith("/search_volume/live")).length;
        expect(localAfterFirst).toBe(1);
        failB = false;
        const retry = await research.runKeywordResearch(owner.id, project.cuid, input);

        // A's list call, A's local call and the overview are free the second time.
        const local = sent.filter((s) => s.path.endsWith("/search_volume/live"));
        expect(local).toHaveLength(2);
        expect(retry.seeds[0]!.cached).toBe(true);
        expect(retry.seeds[0]!.costUsd).toBe(0);
        expect(retry.seeds[1]!.error).toBeUndefined();
        const rows = await db.select().from(researchSearches);
        expect(rows).toHaveLength(1);
        expect(Number(rows[0]!.costUsd)).toBeCloseTo(first.costUsd + retry.costUsd, 6);
        expect(retry.costUsd).toBeGreaterThan(0);
        expect(first.costUsd).toBeGreaterThan(0);
        expect(rows[0]!.cuid).toBe(first.search.cuid);
      });
    });
  });

  describe("review 13: the Google Ads request budget", () => {
    const volumeCalls = () => sent.filter((s) => s.path.endsWith("/search_volume/live")).length;

    it("holds back the 13th request of a minute with provider_busy instead of a failed paid call", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const run = (name: string) =>
          research.runKeywordResearch(
            owner.id,
            project.cuid,
            search({ seeds: name, locationCode: JENA, source: "phrase" }),
          );
        for (let i = 1; i <= 12; i += 1) await run(`seed${i}`);
        expect(volumeCalls()).toBe(12);

        const thirteenth = await run("seed13");

        expect(volumeCalls()).toBe(12);
        expect(thirteenth.localVolumeError).toMatchObject({ code: "provider_busy" });
        // No slot, so no local value: empty cells, not the national numbers.
        expect(thirteenth.seeds[0]!.rows.every((r) => r.volume === null)).toBe(true);
      });
    });

    it("does not spend a slot on an answer the cache holds", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const input = search({ seeds: "a\nb", locationCode: JENA, source: "phrase" });
        for (let i = 0; i < 20; i += 1) await research.runKeywordResearch(owner.id, project.cuid, input);
        // One local call for both seeds (N2), however often it is repeated.
        expect(volumeCalls()).toBe(1);
      });
    });
  });

  describe("round 3 N2: one local call per 1,000 keywords of the run", () => {
    const volumeCalls = () => sent.filter((s) => s.path.endsWith("/search_volume/live"));
    const rowsPerSeed = (count: number) => {
      labsRows = (_path, keyword, limit) =>
        Array.from({ length: Math.min(limit, count) }, (_, i) => `${keyword} w${i}`);
    };
    const failSuggestionsOf = (seed: string, on: () => boolean) =>
      setDataForSeoTransport(async (request) => {
        const body = JSON.parse(request.body ?? "[]")[0] as Record<string, unknown>;
        if (on() && request.url.includes("keyword_suggestions") && body.keyword === seed) {
          return { status: 200, json: { status_code: 20000, tasks: [{ status_code: 50000, status_message: "boom", cost: 0 }] } };
        }
        return transport(request);
      });

    it("buys 5 seeds of 150 rows in a city with exactly one local call, and the estimate says so", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        rowsPerSeed(150);
        const input = search({ seeds: "a\nb\nc\nd\ne", locationCode: JENA, source: "phrase", limit: 150 });

        const estimate = await research.estimateKeywordResearch(owner.id, project.cuid, input);
        const run = await research.runKeywordResearch(owner.id, project.cuid, input);

        expect(volumeCalls()).toHaveLength(1);
        expect((volumeCalls()[0]!.body.keywords as string[]).length).toBe(5 * 151);
        // 5 list calls, the overview and the one local call: not $0.45 for local.
        expect(run.costUsd).toBeCloseTo(5 * (0.012 + 0.00012 * 150) + (0.012 + 0.00012 * 5) + 0.09, 6);
        expect(estimate.expectedUsd).toBeCloseTo(run.costUsd, 6);
        expect(estimate.maxUsd).toBeCloseTo(run.costUsd, 6);
        // The seeds add up to the run, and every seed got its local values.
        expect(run.seeds.reduce((sum, seed) => sum + seed.costUsd, 0) + 0.012 + 0.00012 * 5).toBeCloseTo(run.costUsd, 5);
        expect(run.seeds.every((seed) => seed.rows.every((row) => row.volume === 10))).toBe(true);
      });
    });

    it("splits above 1,000 keywords: 5 seeds of 500 rows are three calls, priced as three", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        rowsPerSeed(500);
        const input = search({ seeds: "a\nb\nc\nd\ne", locationCode: JENA, source: "phrase", limit: 500 });

        const estimate = await research.estimateKeywordResearch(owner.id, project.cuid, input);
        const run = await research.runKeywordResearch(owner.id, project.cuid, input);

        expect(volumeCalls().map((c) => (c.body.keywords as string[]).length).sort((a, b) => a - b)).toEqual([505, 1000, 1000]);
        expect(estimate.expectedUsd).toBeCloseTo(run.costUsd, 6);
        expect(estimate.units).toBe(5 + 1 + 3);
      });
    });

    it("keeps the paid seeds when one fails, and the retry buys one local call with only that seed's keywords", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        let failC = true;
        failSuggestionsOf("c", () => failC);
        const input = search({ seeds: "a\nb\nc\nd\ne", locationCode: JENA, source: "phrase" });

        const first = await research.runKeywordResearch(owner.id, project.cuid, input);
        expect(first.seeds[2]!.error).toBeDefined();
        expect(volumeCalls()).toHaveLength(1);
        const firstKeywords = volumeCalls()[0]!.body.keywords as string[];
        expect(firstKeywords.some((k) => k === "c" || k.startsWith("c "))).toBe(false);
        expect(firstKeywords).toHaveLength(4 * 13);

        failC = false;
        const estimate = await research.estimateKeywordResearch(owner.id, project.cuid, input);
        const retry = await research.runKeywordResearch(owner.id, project.cuid, input);

        expect(volumeCalls()).toHaveLength(2);
        const retryKeywords = volumeCalls()[1]!.body.keywords as string[];
        expect(retryKeywords.sort()).toEqual(["c", ...Array.from({ length: 12 }, (_, i) => `c idea${i}`)].sort());
        // List call of c plus its local call: nothing else is bought a second time.
        expect(retry.costUsd).toBeCloseTo(0.012 + 0.00012 * 12 + 0.09, 6);
        // The estimate prices c's list call at its full 150 rows, plus one local call.
        expect(estimate.maxUsd).toBeCloseTo(0.012 + 0.00012 * 150 + 0.09, 6);
        expect(estimate.seeds.filter((seed) => !seed.cached).map((seed) => seed.seed)).toEqual(["c"]);
        expect(retry.seeds.filter((seed) => seed.cached).map((seed) => seed.seed)).toEqual(["a", "b", "d", "e"]);
        expect(retry.seeds.every((seed) => seed.rows.every((row) => row.volume === 10))).toBe(true);
      });
    });

    it("reopens and exports a seed from the batch it was bought in, also after a retry", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        let failC = true;
        failSuggestionsOf("c", () => failC);
        const input = search({ seeds: "a\nb\nc\nd\ne", locationCode: JENA, source: "phrase" });
        await research.runKeywordResearch(owner.id, project.cuid, input);
        failC = false;
        const retry = await research.runKeywordResearch(owner.id, project.cuid, input);
        const calls = sent.length;

        const all = await research.openResearchSearch(owner.id, project.cuid, retry.search.cuid);
        const one = await research.openResearchSearch(owner.id, project.cuid, retry.search.cuid, { onlySeed: "d" });
        const retried = await research.openResearchSearch(owner.id, project.cuid, retry.search.cuid, { onlySeed: "c" });

        for (const opened of [all, one, retried]) {
          expect(opened.expired).toBe(false);
          if (opened.expired) return;
          expect(opened.missing).toBeNull();
          expect(opened.result.seeds.every((seed) => seed.rows.every((row) => row.volume === 10))).toBe(true);
        }
        const file = await exporter.exportKeywordResearch(owner.id, project.cuid, {
          searchCuid: retry.search.cuid,
          seed: "d",
          format: "csv",
          locale: "en",
        });
        expect(file.rows).toBeGreaterThan(0);
        expect(sent).toHaveLength(calls);
      });
    });
  });

  describe("round 3 N3: a city search whose local call failed", () => {
    const failLocal = () =>
      setDataForSeoTransport(async (request) => {
        if (new URL(request.url).pathname.endsWith("/search_volume/live")) {
          return { status: 200, json: { status_code: 20000, tasks: [{ status_code: 50000, status_message: "boom", cost: 0 }] } };
        }
        return transport(request);
      });

    it("still reopens with the paid national rows, empty local cells and the local volumes listed as missing", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        failLocal();
        const run = await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "hotel", locationCode: JENA, source: "phrase" }));
        expect(run.localVolumeError).toBeDefined();
        const calls = sent.length;

        const opened = await research.openResearchSearch(owner.id, project.cuid, run.search.cuid);

        expect(opened.expired).toBe(false);
        if (opened.expired) return;
        expect(opened.result.seeds[0]!.rows.length).toBeGreaterThan(0);
        expect(opened.result.seeds[0]!.rows.every((row) => row.volume === null)).toBe(true);
        expect(opened.missing).toMatchObject({ seeds: [], localVolumes: ["hotel"], overview: false });
        expect(opened.missing!.estimate.expectedUsd).toBeCloseTo(0.09, 6);
        expect(sent).toHaveLength(calls);
      });
    });

    it("exports such a seed, and keeps no metrics until the local volumes are there", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        failLocal();
        const run = await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "hotel", locationCode: JENA, source: "phrase" }));

        const file = await exporter.exportKeywordResearch(owner.id, project.cuid, {
          searchCuid: run.search.cuid,
          seed: "hotel",
          format: "csv",
          locale: "en",
        });
        expect(file.rows).toBeGreaterThan(0);

        const kept = await metrics.keepResearchMetrics(owner.id, project.cuid, {
          searchCuid: run.search.cuid,
          seed: "hotel",
          keywords: ["hotel idea0"],
        });
        expect(kept).toEqual({ written: 0, withoutMetrics: 1 });
        expect(await db.select().from(projectKeywordMetrics)).toHaveLength(0);
      });
    });

    it("lists a seed without rows of its own as missing only for the seeds that lack answers", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        failLocal();
        const run = await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "hotel\nmotel", locationCode: JENA, source: "phrase" }));

        const opened = await research.openResearchSearch(owner.id, project.cuid, run.search.cuid);

        expect(opened.expired).toBe(false);
        if (opened.expired) return;
        expect(opened.result.seeds.map((seed) => seed.seed)).toEqual(["hotel", "motel"]);
        expect(opened.missing?.localVolumes).toEqual(["hotel", "motel"]);
        // One call for both seeds, not one each.
        expect(opened.missing!.estimate.expectedUsd).toBeCloseTo(0.09, 6);
      });
    });
  });

  describe("round 3 N4: a failed overview is not forgotten", () => {
    const failOverview = (on: () => boolean) =>
      setDataForSeoTransport(async (request) => {
        if (on() && new URL(request.url).pathname.endsWith("/keyword_overview/live")) {
          return { status: 200, json: { status_code: 20000, tasks: [{ status_code: 50000, status_message: "boom", cost: 0 }] } };
        }
        return transport(request);
      });

    it("lists the overview as missing on reopening, prices it, and a retry buys only it", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        let fail = true;
        failOverview(() => fail);
        const input = search({ seeds: "a\nb", source: "phrase" });
        const run = await research.runKeywordResearch(owner.id, project.cuid, input);
        expect(run.overviewError).toBeDefined();

        const opened = await research.openResearchSearch(owner.id, project.cuid, run.search.cuid);

        expect(opened.expired).toBe(false);
        if (opened.expired) return;
        expect(opened.result.seeds).toHaveLength(2);
        expect(opened.missing).toMatchObject({ seeds: [], localVolumes: [], overview: true });
        expect(opened.missing!.estimate.expectedUsd).toBeCloseTo(0.012 + 0.00012 * 2, 6);

        fail = false;
        const before = sent.length;
        const retry = await research.runKeywordResearch(owner.id, project.cuid, input);
        expect(sent.slice(before).map((s) => s.path.split("/").at(-2))).toEqual(["keyword_overview"]);
        expect(retry.overviewError).toBeUndefined();
        const again = await research.openResearchSearch(owner.id, project.cuid, run.search.cuid);
        expect(again.expired || again.missing !== null).toBe(false);
      });
    });
  });

  describe("round 3 N5: a limiter that cannot answer", () => {
    it("fails that seed's local call without sending it, and still records the run that paid", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const redis = getRedis();
        const original = redis.eval.bind(redis) as (...args: unknown[]) => Promise<unknown>;
        vi.spyOn(redis, "eval").mockImplementation(((...args: unknown[]) =>
          String(args[0]).includes("ZREMRANGEBYSCORE")
            ? Promise.reject(new Error("connection lost"))
            : original(...args)) as never);
        try {
          const run = await research.runKeywordResearch(
            owner.id,
            project.cuid,
            search({ seeds: "hotel", locationCode: JENA, source: "phrase" }),
          );

          expect(run.localVolumeError).toMatchObject({ code: "provider_throttle_unavailable" });
          expect(sent.filter((s) => s.path.endsWith("/search_volume/live"))).toHaveLength(0);
          expect(run.seeds[0]!.rows.length).toBeGreaterThan(0);
          const history = await db.select().from(researchSearches);
          expect(history).toHaveLength(1);
          expect(Number(history[0]!.costUsd)).toBeCloseTo(run.costUsd, 6);
        } finally {
          vi.restoreAllMocks();
        }
      });
    });
  });

  describe("round 3 N9: a retry the provider request lock refuses", () => {
    it("names the error of a partial seed, flags the estimate, and buys nothing on the retry", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        setDataForSeoTransport(async (request) => {
          const body = JSON.parse(request.body ?? "[]")[0] as Record<string, unknown>;
          if (request.url.includes("keyword_ideas") && (body.keywords as string[])[0] === "b") {
            sent.push({ path: new URL(request.url).pathname, body });
            throw new DataForSeoTransportError("timeout", "slow", null);
          }
          return transport(request);
        });
        const input = search({ seeds: "a\nb", source: "auto" });

        const first = await research.runKeywordResearch(owner.id, project.cuid, input);
        expect(first.seeds[1]!.notice).toBe("partial");
        expect(first.seeds[1]!.partialError).toMatchObject({ code: expect.stringMatching(/provider_timeout|provider_failed/) });
        expect(first.seeds[0]!.partialError).toBeUndefined();
        const ideasCalls = () => sent.filter((s) => s.path.endsWith("/keyword_ideas/live")).length;
        const callsBefore = ideasCalls();

        const estimate = await research.estimateKeywordResearch(owner.id, project.cuid, input);
        expect(estimate.seeds.find((s) => s.seed === "b")!.blocked).toBe(true);
        expect(estimate.seeds.find((s) => s.seed === "a")!.blocked).toBeUndefined();
        expect(estimate.assumptions.map((a) => a.key)).toContain("retryBlocked");

        const retry = await research.runKeywordResearch(owner.id, project.cuid, input);
        expect(ideasCalls()).toBe(callsBefore);
        expect(retry.seeds[1]!.partialError).toMatchObject({ code: "provider_timeout" });
        expect(retry.costUsd).toBe(0);
      });
    });

    it("does not flag an estimate when nothing is held", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const estimate = await research.estimateKeywordResearch(owner.id, project.cuid, search());
        expect(estimate.seeds.every((s) => s.blocked === undefined)).toBe(true);
        expect(estimate.assumptions.map((a) => a.key)).not.toContain("retryBlocked");
      });
    });
  });

  describe("round 3 N10: input that is no valid id answers 4xx, never 500", () => {
    it("rejects a location code above a Postgres integer with 400 and sends nothing", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        for (const locationCode of [2_147_483_648, 99_999_999_999, 2_147_483_647]) {
          await expect(
            research.estimateKeywordResearch(owner.id, project.cuid, search({ locationCode })),
          ).rejects.toMatchObject({ statusCode: 400, data: { code: "unknown_location" } });
          await expect(
            research.runKeywordResearch(owner.id, project.cuid, search({ locationCode })),
          ).rejects.toMatchObject({ statusCode: 400, data: { code: "unknown_location" } });
        }
        expect(sent).toHaveLength(0);
      });
    });

    it("answers 404 for a search id with control characters, on open, export and metrics", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        for (const searchCuid of ["abc\u0000def", "\u0001", "a b", "x".repeat(65), ""]) {
          await expect(
            research.openResearchSearch(owner.id, project.cuid, searchCuid),
          ).rejects.toMatchObject({ statusCode: 404 });
          await expect(
            exporter.exportKeywordResearch(owner.id, project.cuid, { searchCuid, seed: "a", format: "csv", locale: "en" }),
          ).rejects.toMatchObject({ statusCode: 404 });
          await expect(
            metrics.keepResearchMetrics(owner.id, project.cuid, { searchCuid, seed: "a", keywords: ["a"] }),
          ).rejects.toMatchObject({ statusCode: 404 });
        }
      });
    });

    it("refuses a seed with a control character before anything is sent or paid", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await expect(
          research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "hotel\u0000" })),
        ).rejects.toMatchObject({ statusCode: 400, data: { code: "invalid_seeds" } });
        expect(sent).toHaveLength(0);
      });
    });
  });

  describe("review nits", () => {
    it("finds a wildcard seed again however its stars are padded", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const run = await research.runKeywordResearch(owner.id, project.cuid, search({ seeds: "hotel*one", source: "phrase" }));
        expect(run.seeds[0]!.seed).toBe("hotel * one");

        const file = await exporter.exportKeywordResearch(owner.id, project.cuid, {
          searchCuid: run.search.cuid,
          seed: "hotel*one",
          format: "csv",
          locale: "en",
        });

        expect(file.rows).toBeGreaterThanOrEqual(0);
        await expect(
          exporter.exportKeywordResearch(owner.id, project.cuid, {
            searchCuid: run.search.cuid,
            seed: "hotel * missing",
            format: "csv",
            locale: "en",
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });

    it("sets the call timeout below the gateway's request lock", () => {
      expect(KEYWORD_RESEARCH_TIMEOUT_MS).toBeLessThan(LOCK_TTL_SECONDS * 1000);
    });
  });
});
