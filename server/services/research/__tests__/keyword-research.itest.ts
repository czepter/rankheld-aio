import { eq } from "drizzle-orm";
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
  setDataForSeoTransport,
  type DataForSeoTransport,
} from "#server/infra/provider/dataforseo-http";
import { asSystem } from "#server/services/context";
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

const { runDailyMaintenance } =
  await import("#server/services/provider/maintenance");
const { setProjectSpendLimit } =
  await import("#server/services/spend/project-spend");
const research = await import("../keyword-research");
const metrics = await import("../keyword-metrics");
const exporter = await import("../keyword-research-export");

type Sent = { path: string; body: Record<string, unknown> };

let sent: Sent[] = [];
/** Rows a Labs list call returns, by endpoint and keyword. Default: `rows` fake rows. */
let labsRows: (path: string, keyword: string, limit: number) => string[] = (
  _path,
  keyword,
  limit,
) =>
  Array.from(
    { length: Math.min(limit, 12) },
    (_, i) => `${keyword} ${path_i(i)}`,
  );
let adsVolume: (keyword: string) => Record<string, unknown> | null = (
  keyword,
) => ({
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

function labsItem(keyword: string, position: number) {
  return {
    keyword,
    keyword_info: {
      search_volume: 1000 - position * 10,
      cpc: 0.3,
      competition: 0.4,
      monthly_searches: [{ year: 2026, month: 1, search_volume: 900 }],
    },
    keyword_properties: { keyword_difficulty: 30 + position },
    search_intent_info: { main_intent: "informational" },
  };
}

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
  const body = (
    JSON.parse(request.body ?? "[]") as Record<string, unknown>[]
  )[0]!;
  sent.push({ path, body });

  if (path.endsWith("/keyword_overview/live")) {
    const keywords = body.keywords as string[];
    return {
      status: 200,
      json: answer(
        keywords.map((k, i) => labsItem(k, i)),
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
    const items = path.endsWith("/related_keywords/live")
      ? names.map((n, i) => ({ keyword_data: labsItem(n, i), depth: 1 }))
      : names.map((n, i) => labsItem(n, i));
    return { status: 200, json: answer(items, 0.012 + 0.00012 * items.length) };
  }
  if (path.endsWith("/keywords_for_keywords/live")) {
    const keyword = (body.keywords as string[])[0]!;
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
              {
                keyword: `${keyword} ads one`,
                search_volume: 500,
                cpc: 1.2,
                competition_index: 55,
              },
              {
                keyword: `${keyword} ads two`,
                search_volume: 0,
                cpc: null,
                competition_index: null,
              },
            ],
          },
        ],
      },
    };
  }
  if (path.endsWith("/search_volume/live")) {
    const keywords = body.keywords as string[];
    const rows = keywords
      .map((k) => adsVolume(k))
      .filter((row): row is Record<string, unknown> => row !== null);
    return {
      status: 200,
      json: {
        status_code: 20000,
        cost: 0.09,
        tasks: [
          {
            id: `vol-${sent.length}`,
            status_code: 20000,
            cost: 0.09,
            result: rows,
          },
        ],
      },
    };
  }
  throw new Error(`unexpected path ${path}`);
};

async function clearRedis() {
  const redis = getRedis();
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
      labsLanguageCodes: null,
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
  labsRows = (_path, keyword, limit) =>
    Array.from(
      { length: Math.min(limit, 12) },
      (_, i) => `${keyword} ${path_i(i)}`,
    );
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

const cheapestPaths = (paths: string[]) =>
  paths.map((p) => p.split("/").at(-2));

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
        expect(entries.every((e) => e.feature === "keyword_research")).toBe(
          true,
        );
        expect(entries.every((e) => e.cached === false)).toBe(true);
      });
    });

    it("answers a repeat from the cache: no call, only free cached ledger entries, one history row", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const first = await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search(),
        );
        const callsAfterFirst = sent.length;

        const second = await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search(),
        );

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

        const estimate = await research.estimateKeywordResearch(
          owner.id,
          project.cuid,
          search(),
        );

        expect(estimate.expectedUsd).toBe(0);
        expect(estimate.maxUsd).toBe(0);
        expect(estimate.seeds.every((s) => s.cached)).toBe(true);
      });
    });

    it("switching 'group variants' costs nothing and adds no history row", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        labsRows = (_p, k) => [
          `${k} a b`,
          `${k} b a`,
          `${k} c`,
          `${k} d`,
          `${k} e`,
        ];
        await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "x" }),
        );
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
        const plain = await research.estimateKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "x", source: "phrase" }),
        );
        const refined = await research.estimateKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "x", source: "phrase", clickstream: true }),
        );
        expect(refined.expectedUsd).toBeCloseTo(plain.expectedUsd * 2, 6);
        expect(refined.assumptions.map((a) => a.key)).toContain("clickstream");

        const run = await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "x", source: "phrase", clickstream: true }),
        );

        expect(
          sent.every((s) => s.body.include_clickstream_data === true),
        ).toBe(true);
        expect(run.clickstream).toBe(true);
        await metrics.keepResearchMetrics(owner.id, project.cuid, {
          searchCuid: run.search.cuid,
          seed: "x",
          keywords: ["x idea0"],
        });
        expect(
          (await db.select().from(projectKeywordMetrics))[0]!.clickstream,
        ).toBe(true);
      });
    });

    it("sends no flag when off, and flags the related price as unverified when on", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "x", source: "phrase" }),
        );
        expect(sent.some((s) => "include_clickstream_data" in s.body)).toBe(
          false,
        );

        const related = await research.estimateKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "y", source: "related", clickstream: true }),
        );
        expect(related.assumptions.map((a) => a.key)).toContain(
          "priceUnverified",
        );
      });
    });
  });

  describe("auto and the related call", () => {
    it("adds one related call when fewer than 5 rows come back", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        labsRows = (path, k) =>
          path.includes("related") ? [`${k} r1`, `${k} r2`] : [`${k} s1`];

        const result = await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "solo" }),
        );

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

        await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "solo" }),
        );

        expect(sent.some((s) => s.path.includes("related_keywords"))).toBe(
          false,
        );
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
        expect(estimate.assumptions.map((a) => a.key)).toContain(
          "relatedMayFollow",
        );
      });
    });

    it("uses one source when asked to", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();

        await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "x", source: "related", limit: 300 }),
        );

        expect(cheapestPaths(sent.map((s) => s.path)).sort()).toEqual([
          "keyword_overview",
          "related_keywords",
        ]);
        expect(sent.find((s) => s.path.includes("related"))!.body.limit).toBe(
          300,
        );
      });
    });
  });

  describe("wildcards", () => {
    it("rejects * and * * with wildcard_needs_word", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        for (const seeds of ["*", "* *"]) {
          await expect(
            research.runKeywordResearch(
              owner.id,
              project.cuid,
              search({ seeds }),
            ),
          ).rejects.toMatchObject({
            statusCode: 400,
            data: { code: "wildcard_needs_word" },
            message: "Platzhalter braucht mindestens ein festes Wort",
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

        const lists = sent.filter((s) =>
          s.path.includes("keyword_suggestions"),
        );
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
            search({
              seeds: "best * for dogs",
              locationCode: PERU,
              languageCode: "es",
            }),
          ),
        ).rejects.toMatchObject({
          statusCode: 422,
          data: { code: "wildcard_not_supported" },
        });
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
        expect(zero).toMatchObject({
          volume: 0,
          cpc: 0,
          difficulty: null,
          intent: null,
        });
        expect(nothing).toMatchObject({
          volume: null,
          cpc: null,
          competition: null,
          difficulty: null,
          intent: null,
          monthlySearches: null,
        });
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
        expect(sent.some((s) => s.path.includes("dataforseo_labs"))).toBe(
          false,
        );
        const ideas = sent.find((s) =>
          s.path.includes("keywords_for_keywords"),
        )!;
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
        expect(rows[1]).toMatchObject({
          volume: 0,
          cpc: null,
          competition: null,
        });
        expect(result.seeds[0]!.overview).toMatchObject({
          volume: 10,
          difficulty: null,
          intent: null,
        });
      });
    });

    it("treats a country the locations sync has not covered as basic", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await db
          .update(dataforseoLocations)
          .set({ labsLanguageCodes: null })
          .where(eq(dataforseoLocations.locationCode, DE));

        const estimate = await research.estimateKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "x" }),
        );

        expect(estimate.coverage).toBe("basic");
      });
    });

    it("treats a language the provider does not cover as basic", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const estimate = await research.estimateKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "x", languageCode: "fr" }),
        );
        expect(estimate.coverage).toBe("basic");
      });
    });
  });

  describe("city or region", () => {
    it("replaces volume, CPC and competition with local values and keeps difficulty and intent national", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        labsRows = (_p, k) => [
          `${k} one`,
          `${k} two`,
          `${k} three`,
          `${k} four`,
          `${k} five`,
        ];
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
        const local = sent.filter((s) =>
          s.path.endsWith("/search_volume/live"),
        );
        expect(local).toHaveLength(1);
        expect(local[0]!.body.location_code).toBe(JENA);

        expect(result.market).toMatchObject({
          locationCode: JENA,
          nationalLocationCode: DE,
          nationalLocationName: "Germany",
          isLocal: true,
        });
        const byKeyword = new Map(
          result.seeds[0]!.rows.map((r) => [r.keyword, r]),
        );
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
            return {
              status: 200,
              json: {
                status_code: 50000,
                tasks: [
                  { status_code: 50000, status_message: "boom", cost: 0 },
                ],
              },
            };
          }
          return transport(request);
        });

        const result = await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "hotel", locationCode: JENA }),
        );

        expect(result.localVolumeError).toBeDefined();
        expect(result.seeds[0]!.rows.every((r) => r.volume === null)).toBe(
          true,
        );
      });
    });
  });

  describe("tracked markers", () => {
    it("marks a keyword tracked on mobile only, in the same market", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        labsRows = (_p, k) => [
          `${k} one`,
          `${k} two`,
          `${k} three`,
          `${k} four`,
          `${k} five`,
        ];
        const mobile = await makeSerpKeyword({
          keyword: "hotel one",
          normalizedKeyword: "hotel one",
          locationCode: DE,
          languageCode: "de",
          device: "mobile",
        });
        await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: mobile.id,
          keyword: "hotel one",
          normalizedKeyword: "hotel one",
        });
        const other = await makeSerpKeyword({
          keyword: "hotel two",
          normalizedKeyword: "hotel two",
          locationCode: 2840,
          languageCode: "en",
        });
        await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: other.id,
          keyword: "hotel two",
          normalizedKeyword: "hotel two",
        });

        const result = await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "hotel" }),
        );

        const byKeyword = new Map(
          result.seeds[0]!.rows.map((r) => [r.keyword, r.isTracked]),
        );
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
          research.runKeywordResearch(owner.id, project.cuid, search(), {
            maxCostUsd: 0.01,
          }),
        ).rejects.toMatchObject({
          statusCode: 422,
          data: { code: "cost_above_max" },
        });
        expect(sent).toHaveLength(0);
        expect(await db.select().from(researchSearches)).toHaveLength(0);
      });
    });

    it("accepts the estimate's own maxUsd", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const estimate = await research.estimateKeywordResearch(
          owner.id,
          project.cuid,
          search(),
        );
        const result = await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search(),
          { maxCostUsd: estimate.maxUsd },
        );
        expect(result.seeds).toHaveLength(2);
      });
    });

    it("answers 402 spend_limit_reached for a project over its limit and calls nothing", async () => {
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
        await setProjectSpendLimit("admin-1", project.cuid, 0.01);

        await expect(
          research.runKeywordResearch(owner.id, project.cuid, search()),
        ).rejects.toMatchObject({
          statusCode: 402,
          data: { code: "spend_limit_reached" },
        });
        expect(sent).toHaveLength(0);
      });
    });

    it("refuses without credentials when something would be paid", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        process.env.DATAFORSEO_LOGIN = "";
        await expect(
          research.runKeywordResearch(owner.id, project.cuid, search()),
        ).rejects.toMatchObject({
          statusCode: 503,
          data: { code: "provider_not_configured" },
        });
      });
    });

    it("lets one failing seed fail alone", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        setDataForSeoTransport(async (request) => {
          const body = JSON.parse(request.body ?? "[]")[0] as Record<
            string,
            unknown
          >;
          const keyword = (body.keyword ??
            (body.keywords as string[])[0]) as string;
          if (keyword === "bad" && !request.url.includes("overview")) {
            return {
              status: 200,
              json: {
                status_code: 20000,
                tasks: [
                  { status_code: 40501, status_message: "invalid", cost: 0 },
                ],
              },
            };
          }
          return transport(request);
        });

        const result = await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "good\nbad" }),
        );

        expect(result.seeds[0]!.error).toBeUndefined();
        expect(result.seeds[0]!.rows.length).toBeGreaterThan(0);
        expect(result.seeds[1]!.error).toMatchObject({
          code: "provider_failed",
        });
        expect(result.seeds[1]!.rows).toEqual([]);
      });
    });

    it("rejects 150/300/500 violations, sources and a sixth seed", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await expect(
          research.runKeywordResearch(
            owner.id,
            project.cuid,
            search({ limit: 200 }),
          ),
        ).rejects.toMatchObject({
          statusCode: 400,
          data: { code: "invalid_limit" },
        });
        await expect(
          research.runKeywordResearch(
            owner.id,
            project.cuid,
            search({ seeds: "a,b,c,d,e,f" }),
          ),
        ).rejects.toMatchObject({
          statusCode: 400,
          data: { code: "too_many_seeds" },
        });
        await expect(
          research.runKeywordResearch(
            owner.id,
            project.cuid,
            search({ locationCode: 999 }),
          ),
        ).rejects.toMatchObject({
          statusCode: 400,
          data: { code: "unknown_location" },
        });
        expect(sent).toHaveLength(0);
      });
    });

    it("answers 404 on every function for a foreign project", async () => {
      await withCleanDb(async () => {
        const { project } = await setup();
        const stranger = await makeUser();
        const calls = [
          () => research.suggestSeeds(stranger.id, project.cuid),
          () =>
            research.estimateKeywordResearch(
              stranger.id,
              project.cuid,
              search(),
            ),
          () =>
            research.runKeywordResearch(stranger.id, project.cuid, search()),
          () => research.listResearchSearches(stranger.id, project.cuid),
          () => research.openResearchSearch(stranger.id, project.cuid, "x"),
          () =>
            metrics.keepResearchMetrics(stranger.id, project.cuid, {
              searchCuid: "x",
              seed: "x",
              keywords: ["a"],
            }),
          () =>
            exporter.exportKeywordResearch(stranger.id, project.cuid, {
              searchCuid: "x",
              seed: "x",
              format: "csv",
              locale: "en",
            }),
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
        const run = await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "x" }),
        );

        await expect(
          research.openResearchSearch(owner.id, second.cuid, run.search.cuid),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  });

  describe("history and reopening", () => {
    it("keeps 20 searches; the 21st removes the oldest", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const first = await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "seed 0", source: "phrase" }),
        );
        for (let i = 1; i <= 20; i += 1) {
          await research.runKeywordResearch(
            owner.id,
            project.cuid,
            search({ seeds: `seed ${i}`, source: "phrase" }),
          );
        }

        const list = await research.listResearchSearches(
          owner.id,
          project.cuid,
        );

        expect(list).toHaveLength(20);
        expect(list.map((s) => s.cuid)).not.toContain(first.search.cuid);
        expect(list[0]!.seeds).toEqual(["seed 20"]);
        expect(list[0]).toMatchObject({
          locationCode: DE,
          languageCode: "de",
          limit: 150,
          source: "phrase",
          clickstream: false,
        });
        expect(list[0]!.cachedUntil).not.toBeNull();
        expect(await db.select().from(researchSearches)).toHaveLength(20);
      });
    });

    it("reopens from the cache for free", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const run = await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search(),
        );
        const calls = sent.length;
        const ledger = (await db.select().from(providerCostEntries)).length;

        const opened = await research.openResearchSearch(
          owner.id,
          project.cuid,
          run.search.cuid,
        );

        expect(opened.expired).toBe(false);
        if (opened.expired) return;
        expect(sent).toHaveLength(calls);
        expect(opened.result.costUsd).toBe(0);
        expect(opened.result.seeds.every((s) => s.cached)).toBe(true);
        expect(opened.result.seeds.map((s) => s.rows.length)).toEqual(
          run.seeds.map((s) => s.rows.length),
        );
        // A read leaves no ledger entry.
        expect(await db.select().from(providerCostEntries)).toHaveLength(
          ledger,
        );
      });
    });

    it("offers the estimate and sends nothing once the answers are gone", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const run = await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search(),
        );
        await db.delete(providerResponseCache);
        await clearRedis();
        const calls = sent.length;

        const opened = await research.openResearchSearch(
          owner.id,
          project.cuid,
          run.search.cuid,
        );

        expect(opened.expired).toBe(true);
        if (!opened.expired) return;
        expect(opened.estimate.expectedUsd).toBeGreaterThan(0);
        expect(sent).toHaveLength(calls);
        const [list] = await research.listResearchSearches(
          owner.id,
          project.cuid,
        );
        expect(list!.cachedUntil).not.toBeNull();
      });
    });

    it("lets maintenance expire old answers and then reports no cached-until", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const run = await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "x" }),
        );
        await db.update(researchSearches).set({
          params: {
            ...((await db.select().from(researchSearches))[0]!
              .params as object),
            cachedUntil: "2020-01-01T00:00:00.000Z",
          },
        });
        await runDailyMaintenance();
        const [item] = await research.listResearchSearches(
          owner.id,
          project.cuid,
        );
        expect(item!.cuid).toBe(run.search.cuid);
        expect(item!.cachedUntil).toBeNull();
      });
    });

    it("works for a system actor too", async () => {
      await withCleanDb(async () => {
        const { project } = await setup();
        const result = await research.runKeywordResearch(
          asSystem("test"),
          project.cuid,
          search({ seeds: "x" }),
        );
        expect(result.seeds).toHaveLength(1);
        const [history] = await db.select().from(researchSearches);
        expect(history!.userId).toBeNull();
      });
    });
  });

  describe("suggested seeds", () => {
    it("takes queries at 4-6 or 11-20 with 10 impressions from the last 28 days", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const property = await makeGscProperty({ projectId: project.id });
        await makeDaily({
          propertyId: property.id,
          date: "2026-12-01",
          impressions: 1,
        });
        const q = (
          query: string,
          position: number,
          impressions: number,
          date = "2026-12-01",
        ) =>
          makeDailyQuery({
            propertyId: property.id,
            date,
            query,
            position,
            impressions,
          });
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
        const run = await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "hotel", locationCode: JENA }),
        );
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
        const run = await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "x" }),
        );
        await metrics.keepResearchMetrics(owner.id, project.cuid, {
          searchCuid: run.search.cuid,
          seed: "x",
          keywords: ["x idea0"],
        });
        await db.update(projectKeywordMetrics).set({ volume: 1 });
        await metrics.keepResearchMetrics(owner.id, project.cuid, {
          searchCuid: run.search.cuid,
          seed: "x",
          keywords: ["x idea0"],
        });
        expect((await db.select().from(projectKeywordMetrics))[0]!.volume).toBe(
          1000,
        );

        await db.delete(providerResponseCache);
        await clearRedis();
        const kept = await metrics.keepResearchMetrics(owner.id, project.cuid, {
          searchCuid: run.search.cuid,
          seed: "x",
          keywords: ["x idea1"],
        });
        expect(kept).toEqual({ written: 0, withoutMetrics: 1 });
      });
    });

    it("is project scoped: another project's metrics are not touched", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const second = await makeProject({ userId: owner.id });
        const run = await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "x" }),
        );
        await expect(
          metrics.keepResearchMetrics(owner.id, second.cuid, {
            searchCuid: run.search.cuid,
            seed: "x",
            keywords: ["x idea0"],
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
        expect(await db.select().from(projectKeywordMetrics)).toHaveLength(0);
      });
    });
  });

  describe("export", () => {
    it("exports the filtered, sorted table from the cache and never pays", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const run = await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "x" }),
        );
        const calls = sent.length;

        const file = await exporter.exportKeywordResearch(
          owner.id,
          project.cuid,
          {
            searchCuid: run.search.cuid,
            seed: "x",
            format: "csv",
            locale: "en",
            filter: { q: "idea1" },
            sort: "volume",
            direction: "asc",
          },
        );

        expect(sent).toHaveLength(calls);
        expect(file.fileName).toMatch(
          /-keyword-research-\d{4}-\d{2}-\d{2}\.csv$/,
        );
        const lines = file.body.replace("﻿", "").trim().split("\r\n");
        expect(lines[0]).toBe(
          "Keyword,Volume,CPC,Competition,Difficulty,Intent",
        );
        expect(lines.slice(1).map((l) => l.split(",")[0])).toEqual([
          "x idea11",
          "x idea10",
          "x idea1",
        ]);
        expect(file.rows).toBe(3);
      });
    });

    it("answers 409 result_expired once the result is gone", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const run = await research.runKeywordResearch(
          owner.id,
          project.cuid,
          search({ seeds: "x" }),
        );
        await db.delete(providerResponseCache);
        await clearRedis();
        const calls = sent.length;

        await expect(
          exporter.exportKeywordResearch(owner.id, project.cuid, {
            searchCuid: run.search.cuid,
            seed: "x",
            format: "csv",
            locale: "de",
          }),
        ).rejects.toMatchObject({
          statusCode: 409,
          data: { code: "result_expired" },
        });
        expect(sent).toHaveLength(calls);
      });
    });
  });
});
